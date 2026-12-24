/**
 * Cancel and decline reason labels (#316), approval reason labels (#319), the
 * driver's decision notice (`driver.approval.*`, #322) and the strings of the
 * console cancel picker and the driver decline sheet (#322), split out of
 * `lv.ts` like `lvAdmin`.
 * Spread into `lv`, so `MessageKey` covers them. Keys are `reason.<code>` —
 * `REASON_LABEL_KEYS` in `reasons.ts` pins one per code — and
 * `approval_reason.<code>`, pinned by `APPROVAL_REASON_LABEL_KEYS` in
 * `approval.ts`. This file must not import either (both import `MessageKey`
 * from `lv.ts`).
 */
export const lvReasons = {
  'reason.rider_changed_plans': 'Mainījās plāni',
  'reason.rider_wait_too_long': 'Pārāk ilgi jāgaida',
  'reason.rider_booked_by_mistake': 'Pasūtīts kļūdas pēc',
  'reason.rider_other': 'Cits iemesls',
  'reason.driver_rider_no_show': 'Pasažieris neieradās',
  'reason.driver_vehicle_problem': 'Problēma ar auto',
  'reason.driver_safety_concern': 'Drošības apsvērumi',
  'reason.driver_other': 'Cits iemesls',
  'reason.dispatcher_rider_request': 'Pasažiera lūgums',
  'reason.dispatcher_duplicate_booking': 'Dubults pasūtījums',
  'reason.dispatcher_no_driver_available': 'Nav pieejama šofera',
  'reason.dispatcher_rider_no_show': 'Pasažieris neieradās',
  'reason.dispatcher_other': 'Cits iemesls',
  'reason.system_no_driver_found': 'Šoferis netika atrasts',
  'reason.decline_too_far': 'Pārāk tālu',
  'reason.decline_unwanted_destination': 'Neizdevīgs galamērķis',
  'reason.decline_vehicle_unsuitable': 'Auto nav piemērots',
  'reason.decline_on_break': 'Esmu pārtraukumā',
  'reason.decline_other': 'Cits iemesls',
  'approval_reason.approve_checks_passed': 'Pārbaudes izietas',
  'approval_reason.approve_decision_reviewed': 'Lēmums pārskatīts',
  'approval_reason.approve_other': 'Cits iemesls',
  'approval_reason.reject_documents_missing': 'Trūkst dokumentu',
  'approval_reason.reject_documents_invalid': 'Dokumenti nav derīgi',
  'approval_reason.reject_requirements_not_met': 'Prasības nav izpildītas',
  'approval_reason.reject_safety_concern': 'Drošības apsvērumi',
  'approval_reason.reject_other': 'Cits iemesls',
  'approval_reason.suspend_documents_expired': 'Dokumentiem beidzies termiņš',
  'approval_reason.suspend_requirements_not_met': 'Prasības nav izpildītas',
  'approval_reason.suspend_safety_concern': 'Drošības apsvērumi',
  'approval_reason.suspend_complaint_under_review': 'Tiek izskatīta sūdzība',
  'approval_reason.suspend_own_request': 'Pēc paša lūguma',
  'approval_reason.suspend_other': 'Cits iemesls',
  'approval_reason.reinstate_issue_resolved': 'Problēma atrisināta',
  'approval_reason.reinstate_decision_reviewed': 'Lēmums pārskatīts',
  'approval_reason.reinstate_own_request': 'Pēc paša lūguma',
  'approval_reason.reinstate_other': 'Cits iemesls',
  'approval_reason.review_requested_by_subject': 'Lūgts pārskatīt lēmumu',
  'driver.approval.pending':
    'Jūsu profils vēl gaida apstiprinājumu. Mēs sazināsimies.',
  'driver.approval.suspended': 'Jūsu profils ir apturēts.',
  'driver.approval.rejected': 'Jūsu profils ir noraidīts.',
  'driver.approval.reason': 'Iemesls: {reason}',
  'driver.approval.no_reason': 'Iemesls mūsu ierakstos nav norādīts.',
  'driver.approval.request_review': 'Lūgt pārskatīt lēmumu',
  'driver.approval.review_requested': 'Pārskatīšana ir pieprasīta.',
  'console.cancel_reason_code': 'Iemesls',
  'console.cancel_reason_placeholder': 'Izvēlieties iemeslu',
  'console.cancel_reason_required': 'Izvēlieties atcelšanas iemeslu',
  'console.cancel_note_required': "Iemeslam 'cits' vajag piezīmi",
  'console.cancel_note_required_label': 'Piezīme (obligāta)',
  'console.cancel_note_placeholder': 'Bez vārdiem vai tālruņa numuriem',
  'console.assign_error_cancel_reason_required': 'Atcelšanai vajag iemeslu',
  'console.assign_error_cancel_reason_not_allowed': 'Šo iemeslu nevar izmantot',
  'driver.decline.title': 'Kāpēc atsakāties?',
  'driver.decline.note_label': 'Iemesls, bez vārdiem un tālruņa numuriem',
  'driver.decline.note_required': 'Uzrakstiet īsu iemeslu',
  'driver.decline.send': 'Nosūtīt atteikumu',
  'driver.decline.back': 'Atpakaļ pie piedāvājuma',
  'driver.decline.failed': 'Neizdevās apstiprināt atteikumu. Mēģiniet vēlreiz.',
  'driver.decline.offline': 'Nav savienojuma — atteikt nevar.',
} as const;
