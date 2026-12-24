import { canRequestReview, type DriverApprovalStatus } from '@taxi/shared';

export type GateRoute =
  '/login' | '/onboarding/profile' | '/home' | '/active-ride';

/**
 * The router gate's one decision (D13). A ride in progress outranks
 * everything else a signed-in driver could be sent to (#15): the ride exists
 * whether or not the car still does. A rejected or suspended driver goes home
 * with or without a car (#322): the decision notice is there, and a vehicle
 * would not get them online. For everyone else "has a vehicle" is the whole
 * onboarding test; the profile step is reached on the way there.
 */
export function nextRoute(input: {
  signedIn: boolean;
  vehicles: number;
  activeRideId: string | null;
  approvalStatus: DriverApprovalStatus;
}): GateRoute {
  if (!input.signedIn) return '/login';
  if (input.activeRideId) return '/active-ride';
  if (canRequestReview(input.approvalStatus)) return '/home';
  return input.vehicles === 0 ? '/onboarding/profile' : '/home';
}
