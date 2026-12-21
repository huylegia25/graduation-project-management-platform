import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import {
  scopeToUniversity,
  type TenantContext,
} from '../authorization/index.js';
import { ValidationFailedException } from '../common/validation.js';
import { academicDate } from '../common/academic-calendar.js';
import { CodedConflictException, ERROR_CODES } from '../common/error-codes.js';
import { DatabaseService } from '../database/database.service.js';
import { isUniqueViolation } from './accounts.service.js';
import type {
  CreateTermDto,
  Page,
  TermListQueryDto,
  UpdateTermDto,
} from './dto/administration.dto.js';

export interface TermView {
  id: string;
  universityId: string;
  code: string;
  name: string;
  startDate: string;
  endDate: string;
  status: 'PLANNED' | 'ACTIVE' | 'CLOSED';
  createdAt: Date;
  updatedAt: Date;
}

type TermRow = Omit<TermView, 'startDate' | 'endDate'> & {
  startDate: Date;
  endDate: Date;
};

const toView = (row: TermRow): TermView => ({
  ...row,
  startDate: row.startDate.toISOString().slice(0, 10),
  endDate: row.endDate.toISOString().slice(0, 10),
});

/** Parses YYYY-MM-DD as a UTC calendar date; rejects impossible dates such as 2026-02-31. */
function parseDate(value: string, field: string): Date {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw new ValidationFailedException([{ field, rules: ['isDate'] }]);
  }
  return date;
}

function assertOrder(start: Date, end: Date): void {
  if (end <= start) {
    throw new ValidationFailedException([
      { field: 'endDate', rules: ['mustBeAfterStartDate'] },
    ]);
  }
}

/** Academic terms of one university; the university comes only from the tenant context. */
@Injectable()
export class AcademicTermsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
  ) {}

  async list(
    tenant: TenantContext,
    query: TermListQueryDto,
  ): Promise<Page<TermView>> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const where: Prisma.AcademicTermWhereInput = scopeToUniversity(tenant, {
      ...(query.status ? { status: query.status } : {}),
      ...(query.search
        ? {
            OR: [
              {
                code: { contains: query.search, mode: 'insensitive' as const },
              },
              {
                name: { contains: query.search, mode: 'insensitive' as const },
              },
            ],
          }
        : {}),
    });
    const client = this.database.getClient();
    const [rows, total] = await Promise.all([
      client.academicTerm.findMany({
        where,
        orderBy: [{ startDate: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      client.academicTerm.count({ where }),
    ]);
    return { items: rows.map(toView), total, page, pageSize };
  }

  async get(tenant: TenantContext, id: string): Promise<TermView> {
    const row = await this.database
      .getClient()
      .academicTerm.findFirst({ where: scopeToUniversity(tenant, { id }) });
    if (!row) {
      throw new NotFoundException();
    }
    return toView(row);
  }

  async create(tenant: TenantContext, dto: CreateTermDto): Promise<TermView> {
    const start = parseDate(dto.startDate, 'startDate');
    const end = parseDate(dto.endDate, 'endDate');
    assertOrder(start, end);
    try {
      return await this.database.getClient().$transaction(async (tx) => {
        await this.lockTermEdits(tx, tenant);
        if (end < academicDate()) {
          throw new CodedConflictException(ERROR_CODES.TERM_EXPIRED);
        }
        if (dto.status && dto.status !== 'PLANNED') {
          throw new CodedConflictException(
            ERROR_CODES.TERM_ACTIVATION_NOT_ALLOWED,
          );
        }
        await this.assertNoOverlap(tx, tenant, start, end);
        return toView(
          await tx.academicTerm.create({
            data: {
              universityId: tenant.universityId,
              code: dto.code,
              name: dto.name,
              startDate: start,
              endDate: end,
              status: 'PLANNED',
            },
          }),
        );
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException();
      }
      throw error;
    }
  }

  async update(
    tenant: TenantContext,
    id: string,
    dto: UpdateTermDto,
  ): Promise<TermView> {
    if (Object.values(dto).every((value) => value === undefined)) {
      throw new BadRequestException();
    }
    return this.database.getClient().$transaction(async (tx) => {
      await this.lockTermEdits(tx, tenant);
      const where = scopeToUniversity(tenant, { id });
      const current = await tx.academicTerm.findFirst({ where });
      if (!current) throw new NotFoundException();
      const start =
        dto.startDate === undefined
          ? current.startDate
          : parseDate(dto.startDate, 'startDate');
      const end =
        dto.endDate === undefined
          ? current.endDate
          : parseDate(dto.endDate, 'endDate');
      assertOrder(start, end);
      if (dto.status === 'ACTIVE' && current.status !== 'ACTIVE') {
        const today = academicDate();
        if (current.status !== 'PLANNED' || today < start || today > end) {
          throw new CodedConflictException(
            ERROR_CODES.TERM_ACTIVATION_NOT_ALLOWED,
          );
        }
      }
      // Legacy overlaps can still be renamed or closed without rewriting dates.
      if (
        start.getTime() !== current.startDate.getTime() ||
        end.getTime() !== current.endDate.getTime()
      ) {
        await this.assertNoOverlap(tx, tenant, start, end, id);
      }
      return toView(
        await tx.academicTerm.update({
          where,
          data: {
            name: dto.name,
            status: dto.status,
            startDate: start,
            endDate: end,
          },
        }),
      );
    });
  }

  private async lockTermEdits(
    tx: Prisma.TransactionClient,
    tenant: TenantContext,
  ): Promise<void> {
    // A transaction-scoped lock also serializes the first term for a university.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(
      hashtextextended('academic-terms:' || ${tenant.universityId}::text, 0)
    )::text`;
  }

  private async assertNoOverlap(
    tx: Prisma.TransactionClient,
    tenant: TenantContext,
    start: Date,
    end: Date,
    excludeId?: string,
  ): Promise<void> {
    const overlap = await tx.academicTerm.findFirst({
      where: scopeToUniversity(tenant, {
        startDate: { lte: end },
        endDate: { gte: start },
        ...(excludeId ? { id: { not: excludeId } } : {}),
      }),
      select: { id: true },
    });
    if (overlap)
      throw new CodedConflictException(ERROR_CODES.TERM_DATE_OVERLAP);
  }
}
