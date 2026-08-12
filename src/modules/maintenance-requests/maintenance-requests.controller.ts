import { Controller } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { MaintenanceRequestsService } from './maintenance-requests.service';

@ApiTags('Maintenance Requests')
@Controller('maintenance-requests')
export class MaintenanceRequestsController {
  constructor(
    private readonly maintenanceRequestsService: MaintenanceRequestsService,
  ) {}

  // Placeholder controller endpoints for friend to implement
}
