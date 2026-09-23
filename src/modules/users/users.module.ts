import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from './entities/user.entity';
import { SmartBin } from '../bins/entities/bin.entity';
import { UserLoginEvent } from './entities/user-login-event.entity';
import { UserService } from './users.service';
import { UsersController } from './users.controller';
import { OwnersController } from './owners.controller';
import { SystemSettingsModule } from '../system-settings/system-settings.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([User, SmartBin, UserLoginEvent]),
    SystemSettingsModule,
  ],
  controllers: [OwnersController, UsersController],
  providers: [UserService],
  exports: [UserService],
})
export class UsersModule {}
