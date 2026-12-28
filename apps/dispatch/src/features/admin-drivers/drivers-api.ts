'use client';

import {
  adminDriverDetailSchema,
  adminDriverSummarySchema,
  adminPendingVehicleSchema,
  adminVehicleSchema,
  carrierSchema,
  type AdminDriverDetail,
  type AdminDriverSummary,
  type AdminDriverUpdate,
  type AdminPendingVehicle,
  type AdminVehicle,
  type AdminVehicleUpdate,
  type ApprovalDecisionBody,
  type Carrier,
  type DriverApprovalStatus,
} from '@taxi/shared';
import { z } from 'zod';
import { AdminApiError, adminFetch } from '@/features/admin-shell';

/** The `/admin/drivers` and `/admin/vehicles` calls (#20) and the carriers a car can be linked to (#323), each parsed. */

export function listDrivers(
  approval: DriverApprovalStatus,
): Promise<AdminDriverSummary[]> {
  const params = new URLSearchParams({ approval });
  return adminFetch(
    `/admin/drivers?${params.toString()}`,
    z.array(adminDriverSummarySchema),
  );
}

export function getDriver(id: string): Promise<AdminDriverDetail> {
  // The id comes from the URL. One that is not a uuid names no driver: sent,
  // the api's pipe answers 400 `validation_failed`, which would read as a
  // generic error beside a Retry that can never work.
  if (!z.string().uuid().safeParse(id).success) {
    return Promise.reject(new AdminApiError('driver_not_found'));
  }
  return adminFetch(
    `/admin/drivers/${encodeURIComponent(id)}`,
    adminDriverDetailSchema,
  );
}

export function updateDriver(
  id: string,
  patch: AdminDriverUpdate,
): Promise<AdminDriverDetail> {
  return adminFetch(
    `/admin/drivers/${encodeURIComponent(id)}`,
    adminDriverDetailSchema,
    { method: 'PATCH', body: JSON.stringify(patch) },
  );
}

/** A decision with its reason (#319); the deciding admin comes from the token. */
export function setApproval(
  id: string,
  body: ApprovalDecisionBody,
): Promise<AdminDriverDetail> {
  return adminFetch(
    `/admin/drivers/${encodeURIComponent(id)}/approval`,
    adminDriverDetailSchema,
    { method: 'PUT', body: JSON.stringify(body) },
  );
}

/** The cars waiting for an admin's decision (#391), longest wait first. */
export function listPendingVehicles(): Promise<AdminPendingVehicle[]> {
  return adminFetch('/admin/vehicles/pending', z.array(adminPendingVehicleSchema));
}

export function updateVehicle(
  id: string,
  patch: AdminVehicleUpdate,
): Promise<AdminVehicle> {
  return adminFetch(`/admin/vehicles/${encodeURIComponent(id)}`, adminVehicleSchema, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

/** `setApproval` for a car (#323). */
export function setVehicleApproval(
  id: string,
  body: ApprovalDecisionBody,
): Promise<AdminVehicle> {
  return adminFetch(
    `/admin/vehicles/${encodeURIComponent(id)}/approval`,
    adminVehicleSchema,
    { method: 'PUT', body: JSON.stringify(body) },
  );
}

export function listCarriers(): Promise<Carrier[]> {
  return adminFetch('/admin/carriers', z.array(carrierSchema));
}

/** Retire, never delete (#316): the api keeps the car on every past ride. */
export function retireVehicle(id: string): Promise<null> {
  return adminFetch(`/admin/vehicles/${encodeURIComponent(id)}/retire`, z.null(), {
    method: 'POST',
  });
}
