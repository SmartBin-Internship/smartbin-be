import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from './entities/user.entity';
import { SmartBin } from '../bins/entities/bin.entity';
import { UserService } from './users.service';
import { UsersController } from './users.controller';
import { OwnersController } from './owners.controller';

@Module({
  imports: [TypeOrmModule.forFeature([User, SmartBin])],
  controllers: [OwnersController,UsersController],
  providers: [UserService],
  exports: [UserService],
})
export class UsersModule { }
