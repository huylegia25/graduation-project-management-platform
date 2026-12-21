import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma } from '../generated/prisma/client.js';
import type { Actor } from '../authorization/index.js';
import { CodedConflictException, ERROR_CODES } from '../common/error-codes.js';
import { DatabaseService } from '../database/database.service.js';
import { lockEligibleStudents } from './eligibility.js';
import {
  assertMutable,
  FINAL_DOCUMENT_SUBMISSION,
  isMutable,
  loadActivity,
  lockProject,
  type ActivityContext,
} from './activity-context.js';
import { notifyProject } from './notify.js';
import {
  DOCUMENT_STORAGE,
  environmentUploadLimitMiB,
  newStorageKey,
  type DocumentStorage,
} from './document-storage.js';
import type { ReviewSubmissionDto } from './dto/activities.dto.js';

type FileType = 'PDF' | 'DOC' | 'DOCX';

const FILE_TYPES: Record<
  FileType,
  { extension: string; contentType: string; magic: number[] }
> = {
  PDF: {
    extension: '.pdf',
    contentType: 'application/pdf',
    magic: [0x25, 0x50, 0x44, 0x46, 0x2d],
  },
  DOC: {
    extension: '.doc',
    contentType: 'application/msword',
    magic: [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1],
  },
  DOCX: {
    extension: '.docx',
    contentType:
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    magic: [0x50, 0x4b, 0x03, 0x04],
  },
};

const MIB = 1024 * 1024;

export interface DocumentRules {
  allowedFileTypes: FileType[];
  /** Effective limit: the smaller of the snapshot limit and the environment limit. */
  maxFileSizeMiB: number;
  snapshotMaxFileSizeMiB: number;
  environmentMaxFileSizeMiB: number | null;
}

const documentInclude = {
  uploadedBy: { select: { id: true, fullName: true } },
  reviews: {
    include: { reviewer: { select: { id: true, fullName: true } } },
  },
} satisfies Prisma.ProjectDocumentInclude;

type DocumentRow = Prisma.ProjectDocumentGetPayload<{
  include: typeof documentInclude;
}>;

export interface DocumentView {
  id: string;
  versionNumber: number;
  originalFilename: string;
  fileType: string;
  sizeBytes: number;
  sha256: string;
  status: string;
  uploadedBy: { id: string; fullName: string };
  createdAt: Date;
  review: {
    decision: string;
    feedback: string | null;
    createdAt: Date;
    reviewer: { id: string; fullName: string };
  } | null;
  canReview: boolean;
}

export interface DocumentsView {
  rules: DocumentRules;
  readOnly: boolean;
  canUpload: boolean;
  documents: DocumentView[];
}

export interface DownloadedDocument {
  bytes: Buffer;
  filename: string;
  contentType: string;
}

export function documentRules(
  settings: unknown,
  environmentLimitMiB: number | null = null,
): DocumentRules {
  const s = (settings ?? {}) as Record<string, unknown>;
  const types = Array.isArray(s.allowedFileTypes)
    ? (s.allowedFileTypes.filter(
        (t): t is FileType => typeof t === 'string' && t in FILE_TYPES,
      ) as FileType[])
    : [];
  const size = s.maxFileSizeMiB;
  if (types.length === 0 || typeof size !== 'number' || size < 1) {
    throw new CodedConflictException(ERROR_CODES.COMPONENT_DISABLED);
  }
  const effective =
    environmentLimitMiB === null ? size : Math.min(size, environmentLimitMiB);
  return {
    allowedFileTypes: types,
    maxFileSizeMiB: effective,
    snapshotMaxFileSizeMiB: size,
    environmentMaxFileSizeMiB: environmentLimitMiB,
  };
}

const cleanFilename = (raw: string): string =>
  (raw.split(/[\\/]/).pop() ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f"]/g, '')
    .trim()
    .slice(0, 255);

function detectType(filename: string): FileType | null {
  const lower = filename.toLowerCase();
  const match = (Object.keys(FILE_TYPES) as FileType[]).find((t) =>
    lower.endsWith(FILE_TYPES[t].extension),
  );
  return match ?? null;
}

const hasMagic = (bytes: Buffer, type: FileType): boolean =>
  FILE_TYPES[type].magic.every((b, i) => bytes[i] === b);

const toView = (
  row: DocumentRow,
  context: ActivityContext,
  actor: Actor,
): DocumentView => {
  const review = row.reviews[0];
  return {
    id: row.id,
    versionNumber: row.versionNumber,
    originalFilename: row.originalFilename,
    fileType: row.fileType,
    sizeBytes: row.sizeBytes,
    sha256: row.sha256,
    status: row.status,
    uploadedBy: row.uploadedBy,
    createdAt: row.createdAt,
    review: review
      ? {
          decision: review.decision,
          feedback: review.feedback,
          createdAt: review.createdAt,
          reviewer: review.reviewer,
        }
      : null,
    canReview:
      isMutable(context) &&
      actor.role === 'LECTURER' &&
      context.isSupervisor &&
      row.status === 'SUBMITTED',
  };
};

/** Final document versions of a project; file bytes live in private storage. */
@Injectable()
export class ProjectDocumentsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(DOCUMENT_STORAGE) private readonly storage: DocumentStorage,
  ) {}

  async list(actor: Actor, projectId: string): Promise<DocumentsView> {
    const client = this.database.getClient();
    const context = await loadActivity(
      client,
      actor,
      projectId,
      FINAL_DOCUMENT_SUBMISSION,
    );
    const rules = documentRules(context.settings, environmentUploadLimitMiB());
    const rows = await client.projectDocument.findMany({
      where: { projectId, universityId: context.universityId },
      include: documentInclude,
      orderBy: { versionNumber: 'desc' },
    });
    const latest = rows[0];
    const mutable = isMutable(context);
    return {
      rules,
      readOnly: !mutable,
      canUpload:
        mutable &&
        actor.role === 'STUDENT' &&
        context.isActiveStudent &&
        (!latest || latest.status === 'REVISION_REQUESTED'),
      documents: rows.map((r) => toView(r, context, actor)),
    };
  }

  /**
   * Validates the request against the project's snapshot before the body is read,
   * then stores the file and records the new version.
   */
  async upload(
    actor: Actor,
    projectId: string,
    rawFilename: string,
    readBody: (maxBytes: number) => Promise<Buffer>,
  ): Promise<DocumentView> {
    const client = this.database.getClient();
    const context = await loadActivity(
      client,
      actor,
      projectId,
      FINAL_DOCUMENT_SUBMISSION,
    );
    assertMutable(context);
    if (actor.role !== 'STUDENT' || !context.isActiveStudent) {
      throw new NotFoundException();
    }

    const rules = documentRules(context.settings, environmentUploadLimitMiB());
    const filename = cleanFilename(rawFilename);
    const type = detectType(filename);
    if (!filename || !type || !rules.allowedFileTypes.includes(type)) {
      throw new UnsupportedMediaTypeException();
    }
    const bytes = await readBody(rules.maxFileSizeMiB * MIB);
    if (bytes.length === 0) {
      throw new BadRequestException();
    }
    if (bytes.length > rules.maxFileSizeMiB * MIB) {
      throw new PayloadTooLargeException();
    }
    if (!hasMagic(bytes, type)) {
      throw new UnsupportedMediaTypeException();
    }

    const key = newStorageKey(context.universityId, projectId);
    await this.storage.put(key, bytes);
    let id: string;
    try {
      id = await client.$transaction(async (tx) => {
        const fresh = await loadActivity(
          tx,
          actor,
          projectId,
          FINAL_DOCUMENT_SUBMISSION,
        );
        assertMutable(fresh);
        await lockProject(tx, actor, projectId);
        await lockEligibleStudents(tx, actor.tenant, [actor.userId]);
        const latest = await tx.projectDocument.findFirst({
          where: { projectId },
          orderBy: { versionNumber: 'desc' },
          select: { versionNumber: true, status: true },
        });
        if (latest && latest.status !== 'REVISION_REQUESTED') {
          throw new CodedConflictException(
            ERROR_CODES.DOCUMENT_UPLOAD_NOT_ALLOWED,
          );
        }
        const row = await tx.projectDocument.create({
          data: {
            projectId,
            universityId: context.universityId,
            academicTermId: context.academicTermId,
            versionNumber: (latest?.versionNumber ?? 0) + 1,
            originalFilename: filename,
            fileType: type,
            contentType: FILE_TYPES[type].contentType,
            sizeBytes: bytes.length,
            sha256: createHash('sha256').update(bytes).digest('hex'),
            storageKey: key,
            uploadedById: actor.userId,
          },
          select: { id: true },
        });
        return row.id;
      });
    } catch (error) {
      await this.storage.remove(key).catch(() => undefined);
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === 'P2002' || error.code === 'P2034')
      ) {
        throw new CodedConflictException(
          ERROR_CODES.DOCUMENT_UPLOAD_NOT_ALLOWED,
        );
      }
      throw error;
    }
    // A read failure after commit must not remove the committed document's bytes.
    const row = await client.projectDocument.findUniqueOrThrow({
      where: { id },
      include: documentInclude,
    });
    return toView(row, context, actor);
  }

  async download(
    actor: Actor,
    projectId: string,
    documentId: string,
  ): Promise<DownloadedDocument> {
    const client = this.database.getClient();
    const context = await loadActivity(
      client,
      actor,
      projectId,
      FINAL_DOCUMENT_SUBMISSION,
    );
    const row = await client.projectDocument.findFirst({
      where: { id: documentId, projectId, universityId: context.universityId },
    });
    if (!row) {
      throw new NotFoundException();
    }
    return {
      bytes: await this.storage.get(row.storageKey),
      filename: row.originalFilename,
      contentType: row.contentType,
    };
  }

  async review(
    actor: Actor,
    projectId: string,
    documentId: string,
    dto: ReviewSubmissionDto,
  ): Promise<DocumentView> {
    const client = this.database.getClient();
    const context = await client.$transaction(async (tx) => {
      const ctx = await loadActivity(
        tx,
        actor,
        projectId,
        FINAL_DOCUMENT_SUBMISSION,
      );
      if (actor.role !== 'LECTURER' || !ctx.isSupervisor) {
        throw new NotFoundException();
      }
      assertMutable(ctx);
      await lockProject(tx, actor, projectId);
      const row = await tx.projectDocument.findFirst({
        where: { id: documentId, projectId, universityId: ctx.universityId },
      });
      if (!row) {
        throw new NotFoundException();
      }
      if (row.status !== 'SUBMITTED') {
        throw new CodedConflictException(ERROR_CODES.SUBMISSION_NOT_REVIEWABLE);
      }
      const approved = dto.decision === 'APPROVE';
      await tx.projectDocumentReview.create({
        data: {
          documentId,
          universityId: ctx.universityId,
          reviewerId: actor.userId,
          decision: approved ? 'APPROVED' : 'REVISION_REQUESTED',
          feedback: dto.feedback ?? null,
        },
      });
      await tx.projectDocument.update({
        where: { id: documentId },
        data: { status: approved ? 'APPROVED' : 'REVISION_REQUESTED' },
      });
      await notifyProject(
        tx,
        actor,
        projectId,
        approved
          ? 'Final document approved.'
          : 'Final document revision requested.',
      );
      return ctx;
    });
    const row = await client.projectDocument.findUniqueOrThrow({
      where: { id: documentId },
      include: documentInclude,
    });
    return toView(row, context, actor);
  }
}
