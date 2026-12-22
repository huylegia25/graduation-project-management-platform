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
      const row = await this.database.getClient().academicTerm.create({
        data: {
          universityId: tenant.universityId,
          code: dto.code,
          name: dto.name,
          startDate: start,
          endDate: end,
          status: dto.status ?? 'PLANNED',
        },
      });
      return toView(row);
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
    const current = await this.get(tenant, id);
    const start = parseDate(dto.startDate ?? current.startDate, 'startDate');
    const end = parseDate(dto.endDate ?? current.endDate, 'endDate');
    assertOrder(start, end);
    const result = await this.database.getClient().academicTerm.updateMany({
      where: scopeToUniversity(tenant, { id }),
      data: {
        ...(dto.name === undefined ? {} : { name: dto.name }),
        ...(dto.status === undefined ? {} : { status: dto.status }),
        startDate: start,
        endDate: end,
      },
    });
    if (result.count !== 1) {
      throw new NotFoundException();
    }
    return this.get(tenant, id);
  }
}
