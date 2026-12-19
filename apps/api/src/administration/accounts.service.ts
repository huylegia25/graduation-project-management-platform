import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { normalizeEmail } from '../auth/email.js';
import { ValidationFailedException } from '../common/validation.js';
import { DatabaseService } from '../database/database.service.js';
import { revokeOpenFamilies } from '../auth/auth-sql.js';
import { checkNewPassword } from '../auth/password/password-policy.js';
import { PasswordService } from '../auth/password/password.service.js';
import type { Role } from '../auth/auth.repository.js';

export interface UserView {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  universityId: string | null;
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export const USER_SELECT = {
  id: true,
  email: true,
  fullName: true,
  role: true,
  universityId: true,
  isActive: true,
  mustChangePassword: true,
  lastLoginAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

export interface NewAccount {
  email: string;
  fullName: string;
  initialPassword: string;
}

export function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

/**
 * Account provisioning shared by Platform Admin and University Admin features.
 * Every operation receives a `scope` (role and, for tenants, universityId derived
 * from the authenticated principal) that is part of the query, so a record outside
 * the caller's scope is reported as not found. Accounts are deactivated, never
 * deleted; deactivation and password reset end all sessions of the user in the
 * same transaction (the users trigger requires session_version to be raised).
 */
@Injectable()
export class AccountsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(PasswordService) private readonly passwords: PasswordService,
  ) {}

  /** Validates the approved password policy and returns the scrypt hash. */
  async hashInitialPassword(
    password: string,
    context: { email: string; fullName: string; universityCode?: string },
    field = 'initialPassword',
  ): Promise<string> {
    const rules = checkNewPassword(password, context);
    if (rules.length > 0) {
      throw new ValidationFailedException([{ field, rules }]);
    }
    return this.passwords.hash(password);
  }

  /** Creates a user with mustChangePassword inside the caller's transaction. */
  async createIn(
    tx: Prisma.TransactionClient,
    data: {
      role: Role;
      universityId: string | null;
      email: string;
      fullName: string;
      passwordHash: string;
    },
  ): Promise<UserView> {
    try {
      return await tx.user.create({
        data: { ...data, isActive: true, mustChangePassword: true },
        select: USER_SELECT,
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException();
      }
      throw error;
    }
  }

  async create(
    data: { role: Role; universityId: string | null } & NewAccount,
    universityCode?: string,
  ): Promise<UserView> {
    const passwordHash = await this.hashInitialPassword(data.initialPassword, {
      email: data.email,
      fullName: data.fullName,
      universityCode,
    });
    return this.database.getClient().$transaction((tx) =>
      this.createIn(tx, {
        role: data.role,
        universityId: data.universityId,
        email: data.email,
        fullName: data.fullName,
        passwordHash,
      }),
    );
  }

  async list(
    scope: Prisma.UserWhereInput,
    query: {
      search?: string;
      status?: 'active' | 'inactive';
      page?: number;
      pageSize?: number;
    },
  ): Promise<{
    items: UserView[];
    total: number;
    page: number;
    pageSize: number;
  }> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const where: Prisma.UserWhereInput = {
      AND: [
        scope,
        query.status ? { isActive: query.status === 'active' } : {},
        query.search
          ? {
              OR: [
                { email: { contains: query.search, mode: 'insensitive' } },
                { fullName: { contains: query.search, mode: 'insensitive' } },
              ],
            }
          : {},
      ],
    };
    const client = this.database.getClient();
    const [items, total] = await Promise.all([
      client.user.findMany({
        where,
        select: USER_SELECT,
        orderBy: [{ fullName: 'asc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      client.user.count({ where }),
    ]);
    return { items, total, page, pageSize };
  }

  async get(scope: Prisma.UserWhereInput, id: string): Promise<UserView> {
    const user = await this.database
      .getClient()
      .user.findFirst({ where: { AND: [scope, { id }] }, select: USER_SELECT });
    if (!user) {
      throw new NotFoundException();
    }
    return user;
  }

  async update(
    scope: Prisma.UserWhereInput,
    id: string,
    data: { email?: string; fullName?: string },
  ): Promise<UserView> {
    await this.get(scope, id);
    try {
      return await this.database.getClient().user.update({
        where: { id },
        data: {
          ...(data.email === undefined
            ? {}
            : { email: normalizeEmail(data.email) }),
          ...(data.fullName === undefined ? {} : { fullName: data.fullName }),
        },
        select: USER_SELECT,
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException();
      }
      throw error;
    }
  }

  async setActive(
    scope: Prisma.UserWhereInput,
    id: string,
    active: boolean,
  ): Promise<UserView> {
    await this.get(scope, id);
    return this.database.getClient().$transaction(async (tx) => {
      const now = new Date();
      const user = await tx.user.update({
        where: { id },
        data: active
          ? { isActive: true }
          : { isActive: false, sessionVersion: { increment: 1 } },
        select: USER_SELECT,
      });
      if (!active) {
        await revokeOpenFamilies(tx, id, 'USER_DEACTIVATED', now);
      }
      return user;
    });
  }

  /** Sets a temporary password, forces a change at next sign-in and ends all sessions. */
  async resetPassword(
    scope: Prisma.UserWhereInput,
    id: string,
    newPassword: string,
    universityCode?: string,
  ): Promise<void> {
    const user = await this.get(scope, id);
    const passwordHash = await this.hashInitialPassword(
      newPassword,
      { email: user.email, fullName: user.fullName, universityCode },
      'newPassword',
    );
    await this.database.getClient().$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: {
          passwordHash,
          mustChangePassword: true,
          sessionVersion: { increment: 1 },
          failedLoginAttempts: 0,
          firstFailedLoginAt: null,
          lockedUntil: null,
        },
      });
      await revokeOpenFamilies(tx, id, 'PASSWORD_CHANGE', new Date());
    });
  }
}
