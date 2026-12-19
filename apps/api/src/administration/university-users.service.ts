import { Inject, Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import type { TenantContext } from '../authorization/index.js';
import { DatabaseService } from '../database/database.service.js';
import { AccountsService, type UserView } from './accounts.service.js';
import type {
  CreateUniversityUserDto,
  Page,
  UserListQueryDto,
} from './dto/administration.dto.js';

/** Lecturer and student management; every query is scoped to the caller's university. */
@Injectable()
export class UniversityUsersService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(AccountsService) private readonly accounts: AccountsService,
  ) {}

  private scope(
    tenant: TenantContext,
    role?: 'LECTURER' | 'STUDENT',
  ): Prisma.UserWhereInput {
    return {
      universityId: tenant.universityId,
      role: role ?? { in: ['LECTURER', 'STUDENT'] },
    };
  }

  private async universityCode(
    tenant: TenantContext,
  ): Promise<string | undefined> {
    const university = await this.database.getClient().university.findUnique({
      where: { id: tenant.universityId },
      select: { code: true },
    });
    return university?.code;
  }

  list(
    tenant: TenantContext,
    query: UserListQueryDto,
  ): Promise<Page<UserView>> {
    return this.accounts.list(this.scope(tenant, query.role), query);
  }

  get(tenant: TenantContext, id: string): Promise<UserView> {
    return this.accounts.get(this.scope(tenant), id);
  }

  async create(
    tenant: TenantContext,
    dto: CreateUniversityUserDto,
  ): Promise<UserView> {
    return this.accounts.create(
      {
        role: dto.role,
        email: dto.email,
        fullName: dto.fullName,
        initialPassword: dto.initialPassword,
        universityId: tenant.universityId,
      },
      await this.universityCode(tenant),
    );
  }

  update(
    tenant: TenantContext,
    id: string,
    data: { email?: string; fullName?: string },
  ): Promise<UserView> {
    return this.accounts.update(this.scope(tenant), id, data);
  }

  setActive(
    tenant: TenantContext,
    id: string,
    active: boolean,
  ): Promise<UserView> {
    return this.accounts.setActive(this.scope(tenant), id, active);
  }

  async resetPassword(
    tenant: TenantContext,
    id: string,
    newPassword: string,
  ): Promise<void> {
    await this.accounts.resetPassword(
      this.scope(tenant),
      id,
      newPassword,
      await this.universityCode(tenant),
    );
  }
}
