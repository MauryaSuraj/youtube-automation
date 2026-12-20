import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { HealthService, HealthStatus } from './health.service';

interface HealthControllerResponse {
  status: 'healthy' | 'degraded';
  timestamp: string;
  services: Record<string, {
    status: HealthStatus;
    detail?: string;
    capacityStatus?: 'available' | 'unknown';
    availableBytes?: number;
    totalBytes?: number;
    capacityDetail?: string;
  }>;
}

@ApiTags('Health')
@Controller({ path: 'health', version: '1' })
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Get()
  @ApiOkResponse({ description: 'Aggregated platform health state' })
  async getHealth(): Promise<HealthControllerResponse> {
    return this.healthService.getHealth();
  }
}
