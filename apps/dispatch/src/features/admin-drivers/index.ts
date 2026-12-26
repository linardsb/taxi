/**
 * The admin driver-review slice's public API (#20): the `/admin/drivers`
 * screen, plus the approval-status labels and form styles the carrier portal's
 * drivers screen shares (#323). Everything else — the list, the detail forms,
 * the api calls — is slice-private.
 */
export { APPROVAL_LABEL } from './approval-labels';
export { DriversScreen } from './drivers-screen';
export { alertStyle, fieldStyle, inputStyle, statusStyle } from './form-styles';
