import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { revokeOpenFamilies } from '../auth/auth-sql.js';
import { DatabaseService } from '../database/database.service.js';
import {
  AccountsService,
  isUniqueViolation,
  type UserView,
} from './accounts.service.js';
import type {
  CreateUniversityDto,
  NewAccountDto,
  Page,
  PageQueryDto,
} from './dto/administration.dto.js';

export interface UniversityView {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const UNIVERSITY_SELECT = {
  id: true,
  code: true,
  name: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} as const;

/** Platform-level administration of universities and their University Admin accounts. */
@Injectable()
export class UniversitiesService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(AccountsService) private readonly accounts: AccountsService,
  ) {}

  async list(query: PageQueryDto): Promise<Page<UniversityView>> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const where: Prisma.UniversityWhereInput = {
      AND: [
        query.status ? { isActive: query.status === 'active' } : {},
        query.search
          ? {
              OR: [
                { code: { contains: query.search, mode: 'insensitive' } },
                { name: { contains: query.search, mode: 'insensitive' } },
              ],
            }
          : {},
      ],
    };
    const client = this.database.getClient();
    const [items, total] = await Promise.all([
      client.university.findMany({
        where,
        select: UNIVERSITY_SELECT,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      client.university.count({ where }),
    ]);
    return { items, total, page, pageSize };
  }

  async get(id: string): Promise<UniversityView> {
    const university = await this.database
      .getClient()
      .university.findUnique({ where: { id }, select: UNIVERSITY_SELECT });
    if (!university) {
      throw new NotFoundException();
    }
    return university;
  }

  /** Creates the university and its first University Admin atomically. */
  async create(
    dto: CreateUniversityDto,
  ): Promise<{ university: UniversityView; admin: UserView }> {
    const passwordHash = await this.accounts.hashInitialPassword(
      dto.admin.initialPassword,
      {
        email: dto.admin.email,
        fullName: dto.admin.fullName,
        universityCode: dto.code,
      },
      'admin.initialPassword',
    );
    try {
      return await this.database.getClient().$transaction(async (tx) => {
        const university = await tx.university.create({
          data: { code: dto.code, name: dto.name },
          select: UNIVERSITY_SELECT,
        });
        const admin = await this.accounts.createIn(tx, {
          role: 'UNIVERSITY_ADMIN',
          universityId: university.id,
          email: dto.admin.email,
          fullName: dto.admin.fullName,
          passwordHash,
        });
        return { university, admin };
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException();
      }
      throw error;
    }
  }

  async rename(id: string, name: string): Promise<UniversityView> {
    await this.get(id);
    return this.database.getClient().university.update({
      where: { id },
      data: { name },
      select: UNIVERSITY_SELECT,
    });
  }

  /**
   * Deactivation makes every session of the university's users obsolete (a
   * database trigger raises their session_version); open families are also
   * revoked for the evidence trail. Nothing is deleted.
   */
  async setActive(id: string, active: boolean): Promise<UniversityView> {
    await this.get(id);
    return this.database.getClient().$transaction(async (tx) => {
      const university = await tx.university.update({
        where: { id },
        data: { isActive: active },
        select: UNIVERSITY_SELECT,
      });
      if (!active) {
        const users = await tx.user.findMany({
          where: { universityId: id },
          select: { id: true },
        });
        for (const user of users) {
          await revokeOpenFamilies(
            tx,
            user.id,
            'UNIVERSITY_DEACTIVATED',
            new Date(),
          );
        }
      }
      return university;
    });
  }

  private adminScope(universityId: string): Prisma.UserWhereInput {
    return { role: 'UNIVERSITY_ADMIN', universityId };
  }

  async listAdmins(
    universityId: string,
    query: PageQueryDto,
  ): Promise<Page<UserView>> {
    await this.get(universityId);
    return this.accounts.list(this.adminScope(universityId), query);
  }

  async createAdmin(
    universityId: string,
    dto: NewAccountDto,
  ): Promise<UserView> {
    const university = await this.get(universityId);
    return this.accounts.create(
      {
        email: dto.email,
        fullName: dto.fullName,
        initialPassword: dto.initialPassword,
        role: 'UNIVERSITY_ADMIN',
        universityId,
      },
      university.code,
    );
  }

  private async scopeOfAdmin(userId: string): Promise<{
    scope: Prisma.UserWhereInput;
    universityCode?: string;
  }> {
    const user = await this.database.getClient().user.findFirst({
      where: { id: userId, role: 'UNIVERSITY_ADMIN' },
      select: { universityId: true, university: { select: { code: true } } },
    });
    if (!user?.universityId) {
      throw new NotFoundException();
    }
    return {
      scope: this.adminScope(user.universityId),
      universityCode: user.university?.code,
    };
  }

  async updateAdmin(
    userId: string,
    data: { email?: string; fullName?: string },
  ): Promise<UserView> {
    const { scope } = await this.scopeOfAdmin(userId);
    return this.accounts.update(scope, userId, data);
  }

  async setAdminActive(userId: string, active: boolean): Promise<UserView> {
    const { scope } = await this.scopeOfAdmin(userId);
    return this.accounts.setActive(scope, userId, active);
  }

  async resetAdminPassword(userId: string, newPassword: string): Promise<void> {
    const { scope, universityCode } = await this.scopeOfAdmin(userId);
    await this.accounts.resetPassword(
      scope,
      userId,
      newPassword,
      universityCode,
    );
  }
}
