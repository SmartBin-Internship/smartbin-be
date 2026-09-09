export enum ActivityAction {
  CREATE = 'CREATE',
  UPDATE = 'UPDATE',
  DELETE = 'DELETE',
  STATUS_CHANGE = 'STATUS_CHANGE',
  ASSIGN = 'ASSIGN',
  UNASSIGN = 'UNASSIGN',
  ACKNOWLEDGE = 'ACKNOWLEDGE',
  RESOLVE = 'RESOLVE',
  BULK_RESOLVE = 'BULK_RESOLVE',
  BATCH_ACK = 'BATCH_ACK',
  LOGIN = 'LOGIN',
  LOGOUT = 'LOGOUT',
  EXPORT = 'EXPORT',
  SIMULATE = 'SIMULATE',
}

export enum ActivityResource {
  BINS = 'bins',
  GATEWAYS = 'gateways',
  ALERTS = 'alerts',
  MAINTENANCE = 'maintenance_requests',
  USERS = 'users',
  COLLECTORS = 'collectors',
  CMS = 'cms',
  AUTH = 'auth',
  SYSTEM = 'system',
}

export enum ActivityStatus {
  SUCCESS = 'SUCCESS',
  FAILED = 'FAILED',
}

export enum ActivityLogSortBy {
  CREATED_AT = 'createdAt',
  ACTION = 'action',
  RESOURCE = 'resource',
  USER_NAME = 'userName',
}

export enum SortOrder {
  ASC = 'ASC',
  DESC = 'DESC',
}
