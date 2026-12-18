import { ApiProperty } from '@nestjs/swagger';
import type { DatabaseUnavailableStatus } from './health.service.js';

export class ApiHealthResponse {
  @ApiProperty({ enum: ['ok'] })
  status!: 'ok';

  @ApiProperty({ enum: ['api'] })
  service!: 'api';

  @ApiProperty({ format: 'date-time' })
  timestamp!: string;
}

export class DatabaseHealthResponse {
  @ApiProperty({ enum: ['ok'] })
  status!: 'ok';
}

export class DatabaseUnavailableResponse {
  @ApiProperty({
    enum: ['unavailable', 'not_configured', 'disabled'],
    description: '`disabled` is always returned in Production.',
  })
  status!: DatabaseUnavailableStatus;
}
