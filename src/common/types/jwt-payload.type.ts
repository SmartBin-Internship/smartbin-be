import { UserRole } from '../enums/role.enum';

export interface JwtPayload {
  sub: string;
  email: string;
  role: UserRole;
  district?: string | null;
}

export interface ValidatedUser {
  userId: string;
  email: string;
  role: UserRole;
  district?: string | null;
}
