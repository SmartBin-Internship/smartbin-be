import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  HttpStatus,
  Param,
  ParseFilePipeBuilder,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { MinioService } from './minio.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../users/entities/user.entity';

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10MB

@ApiTags('Media')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.SUPER_ADMIN)
@Controller('media')
export class MediaController {
  constructor(private readonly minioService: MinioService) {}

  @Get()
  @ApiOperation({
    summary: 'List every image in the media library (Super Admin only)',
  })
  @ApiResponse({ status: 200, description: 'Media library contents' })
  list() {
    return this.minioService.list();
  }

  @Post()
  @ApiOperation({
    summary: 'Upload an image to the media library (Super Admin only)',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @UseInterceptors(
    FileInterceptor('file', {
      // Bound memory use while receiving the upload: Multer aborts the stream
      // once this many bytes arrive, before the whole file is buffered. The
      // ParseFilePipe size validator below still guards the completed upload.
      limits: { fileSize: MAX_FILE_SIZE_BYTES },
    }),
  )
  async upload(
    @UploadedFile(
      new ParseFilePipeBuilder()
        // SVG is intentionally excluded: it is a text format that Nest's
        // buffer-sniffing FileTypeValidator cannot verify, and serving
        // unsanitised SVG from the media library is a stored-XSS vector.
        .addFileTypeValidator({
          fileType: /^image\/(png|jpe?g|gif|webp)$/,
        })
        .addMaxSizeValidator({ maxSize: MAX_FILE_SIZE_BYTES })
        .build({
          errorHttpStatusCode: HttpStatus.UNPROCESSABLE_ENTITY,
          exceptionFactory: (error) =>
            new BadRequestException(`Invalid image upload: ${error}`),
        }),
    )
    file: Express.Multer.File,
  ) {
    return this.minioService.upload(file);
  }

  @Delete(':key')
  @ApiOperation({ summary: 'Delete an uploaded image (Super Admin only)' })
  async remove(@Param('key') key: string) {
    await this.minioService.remove(key);
    return { key, deleted: true };
  }
}
