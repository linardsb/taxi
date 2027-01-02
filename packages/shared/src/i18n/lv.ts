import { lvAdmin } from './lv-admin';
import { lvOrders } from './lv-orders';
import { lvReasons } from './lv-reasons';
import { lvRider } from './lv-rider';
import { lvTripCard } from './lv-trip-card';
import { lvTrips } from './lv-trips';

/**
 * The LATVIAN catalog — and the REFERENCE dictionary for the other two.
 *
 * `MessageKey` derives from this object, and `i18n.ts`'s `satisfies` clause
 * forces `ru`/`en` to carry exactly the same keys, so a key added here without
 * a translation fails typecheck rather than rendering blank to a rider.
 *
 * SMS bodies are deliberately terse, and 160 is the WRONG number for this
 * catalog: GSM-7 has no Latvian diacritics, so every string here is UCS-2 and
 * a billed segment is 70 characters (#136). The two linked templates below are
 * budgeted to the character — `tests/sms-budget.test.ts` asserts their exact
 * rendered length at the maximum of every bound, so a copy edit that costs a
 * segment reddens rather than shipping.
 */
export const lv = {
  'sms.booking_confirmed': 'Jūsu taksometrs ir rezervēts.',
  // Now differs from the line above by exactly ' {link}'. Intended.
  'sms.booking_confirmed_phone': 'Jūsu taksometrs ir rezervēts. {link}',
  // A multi-car order (#22): one text for the order, not one per car.
  'sms.booking_confirmed_order':
    'Jūsu pasūtījums ir rezervēts. Taksometri: {count}.',
  // No period after `min`: it is 1 character of a budget with 1 to spare.
  'sms.driver_assigned': 'Šoferis {driver}, {plate}, ~{eta} min {link}',
  'sms.driver_arrived': 'Jūsu taksometrs ({plate}) ir klāt.',
  'sms.driver_arrived_pin': 'Jūsu taksometrs ({plate}) ir klāt. PIN: {pin}',
  // Working copy; the reason in the text goes to the lawyer with G6 (K2, MK 541
  // p. 7.3). Billed up to `SMS_DRIVER_CANCELLED_MAX_SEGMENTS`.
  'sms.driver_cancelled':
    'Šoferis atcēla braucienu ({plate}). Iemesls: {reason}. Varat pasūtīt vēlreiz.',
  'sms.driver_cancelled_car':
    'Šoferis atcēla auto {plate}. Iemesls: {reason}. Varat pasūtīt vēlreiz.',
  // Deliberately diacritic-free: GSM-7 keeps the OTP at 1 billed segment.
  'sms.otp_code': 'Sakta Cab kods: {code}',
  'page.title': 'Jūsu brauciens',
  'page.searching': 'Meklējam jums šoferi…',
  'page.assigned': 'Šoferis ir atrasts',
  'page.arriving': 'Šoferis ir ceļā',
  'page.arrived': 'Jūsu taksometrs ir klāt',
  'page.in_progress': 'Brauciens ir sācies',
  'page.eta_minutes': 'Ieradīsies pēc ~{eta} min',
  'page.call_dispatch': 'Zvanīt dispečeram',
  'page.completed': 'Brauciens ir pabeigts.',
  'page.cancelled': 'Brauciens ir atcelts.',
  'page.expired': 'Šī saite vairs nav aktīva.',
  'page.not_found': 'Brauciens nav atrasts.',
  'page.position_updated': 'Atrašanās vieta atjaunota {time}',
  'page.connection_lost':
    'Savienojums zudis. Rādām pēdējos zināmos datus ({time}).',
  'page.too_many_viewers':
    'Šo braucienu pašlaik seko pārāk daudz cilvēku. Pamēģiniet pēc brīža.',
  'page.retry': 'Mēģināt vēlreiz',
  // Dispatch console (#18). `console.live/reconnecting/offline` are the
  // truthful connection pill — derived from frame receipt, not socket flags.
  'console.title': 'Sakta Cab — dispečera konsole',
  'console.loading': 'Ielādē…',
  'console.live': 'Tiešraide',
  'console.reconnecting': 'Atjaunojas…',
  'console.offline': 'Bezsaistē',
  'console.queue_requested': 'Gaida šoferi',
  'console.queue_offered': 'Piedāvāti',
  'console.queue_active': 'Aktīvie braucieni',
  'console.empty_queue': 'Nav braucienu',
  'console.zones': 'Zonas',
  'console.map': 'Karte',
  // Two different facts, deliberately two keys: an empty RANK is answered by
  // sending a car, a city with no configured zones by ringing whoever
  // configures them.
  'console.zone_empty': '(tukšs)',
  'console.zone_none_configured': 'Nevienai zonai nav konfigurācijas',
  'console.map_alt':
    'Karte ar šoferu atrašanās vietām. Šoferu saraksts ar to statusu ir zemāk.',
  'console.status_requested': 'Meklē šoferi',
  'console.status_offered': 'Piedāvāts šoferim',
  'console.status_queued': 'Rindā',
  'console.status_accepted': 'Šoferis pieņēmis',
  'console.status_arriving': 'Šoferis ceļā',
  'console.status_arrived': 'Šoferis klāt',
  'console.status_in_progress': 'Brauciens sācies',
  'console.driver_status_online': 'Tiešsaistē',
  'console.driver_status_on_ride': 'Izpilda braucienu',
  'console.driver_status_offline': 'Nav tiešsaistē',
  'console.drivers_title': 'Šoferi',
  'console.drivers_empty': 'Neviens šoferis nav tiešsaistē',
  'console.driver_streaming': 'Raida',
  // {age} is mm:ss and can exceed 59:59 — an `on_ride` driver is never swept
  // offline, so the silence is unbounded and the digits must keep counting.
  'console.driver_silent': 'Klusē {age}',
  'console.driver_no_signal': 'Nav signāla',
  // A NAME LIST, not a count: formatMessage does plain {placeholder} replace
  // with no plural support, and Latvian agreement (1 šoferis / 2 šoferi /
  // 21 šoferis) cannot be expressed here. Naming them is what Dina acts on.
  //
  // STATE-NEUTRAL, deliberately not «Klusē». The summary names every driver
  // who is not «Raida» — both the stopped-streaming ones and the ones who
  // have never sent a fix — so it must not pick the stopped-streaming word.
  // The row keeps three states and «Klusē» stays `console.driver_silent`'s;
  // this one claims only what `!== 'live'` proves (PR #236 review round 2,
  // M3).
  'console.drivers_silent_summary': 'Nav datu: {names}',
  'console.alert_unclaimed': 'Nepieņemts pasūtījums',
  'console.alert_sms_failed': 'Neizdevās nosūtīt {kind}',
  'console.sms_kind_booking_confirmed': 'apstiprinājuma SMS',
  'console.sms_kind_driver_assigned': 'šofera piešķiršanas SMS',
  'console.sms_kind_driver_arrived': 'ierašanās SMS',
  'console.sms_kind_driver_cancelled': 'SMS par šofera atcelšanu',
  'console.alert_offline': 'Savienojums ar serveri zudis',
  'console.alert_ack': 'Apstiprināt',
  'console.alerts_muted': 'Skaņa izslēgta',
  'console.alerts_unmuted': 'Skaņa ieslēgta',
  'console.stale_banner': 'Bezsaistē. Rādām pēdējos zināmos datus ({time}).',
  // Connected but no fresh frame — «Bezsaistē» would be a lie here.
  'console.stale_banner_silent':
    'Nav jaunu datu. Rādām pēdējos zināmos datus ({time}).',
  'console.retry': 'Mēģināt vēlreiz',
  'console.login_title': 'Sakta Cab — pieslēgšanās',
  'console.phone': 'Tālruņa numurs',
  'console.phone_placeholder': '+371…',
  'console.send_code': 'Sūtīt kodu',
  'console.code': 'Apstiprinājuma kods',
  'console.sign_in': 'Pieslēgties',
  'console.no_access': 'Šim kontam šeit nav piekļuves',
  'console.wrong_code': 'Nepareizs vai novecojis kods',
  'console.request_failed': 'Neizdevās nosūtīt kodu. Mēģiniet vēlreiz.',
  // Force-assign / override (#19, S9-2). Two verbs: «Piešķirt» puts a car on a
  // ride with none, «Piešķirt atkārtoti» swaps the car already on it.
  'console.assign': 'Piešķirt',
  'console.reassign': 'Piešķirt atkārtoti',
  // The row buttons' ACCESSIBLE names. The visible label stays short; these
  // carry the pickup so twelve rows do not announce as twelve identical
  // buttons while tabbing (#120 review M6).
  'console.assign_ride_at': 'Piešķirt braucienu — {address}',
  'console.reassign_ride_at': 'Piešķirt atkārtoti braucienu — {address}',
  'console.cancel_ride_at': 'Atcelt braucienu — {address}',
  'console.badge_announce_arrival': 'Pieteikšanās balsī',
  'console.show_pin': 'Rādīt PIN',
  'console.show_pin_at': 'Rādīt PIN — {address}',
  'console.pin_title': 'PIN kods iekāpšanai',
  'console.pin_hint': 'Nosauciet to zvanītājam. Šoferim to nesakiet.',
  'console.pin_failed': 'Neizdevās nolasīt PIN. Mēģiniet vēlreiz.',
  'console.pin_error_not_arrived': 'PIN var nolasīt, kamēr auto gaida.',
  'console.assign_title': 'Piešķirt šoferi',
  'console.reassign_title': 'Piešķirt braucienu atkārtoti',
  'console.assign_pick_driver': 'Izvēlieties šoferi',
  'console.assign_filter': 'Meklēt pēc vārda, numura zīmes vai tālruņa',
  'console.assign_no_drivers': 'Nav neviena šofera',
  'console.assign_reason': 'Iemesls (nav obligāts)',
  'console.assign_confirm': 'Apstiprināt',
  'console.assign_back': 'Atpakaļ',
  'console.assign_cancel': 'Atcelt',
  'console.assign_submitting': 'Piešķir…',
  'console.assign_on_ride': 'Izpilda braucienu',
  // The override is deliberately NOT filtered through the matching rules
  // (S9-2) — so an offline or busy driver is a WARNING plus a second confirm,
  // never a block. Dina has the driver on the phone; his app crashed.
  'console.assign_offline_warning':
    '{name} nav tiešsaistē — piešķirt tik un tā?',
  'console.assign_on_ride_warning':
    '{name} jau izpilda braucienu — piešķirt tik un tā?',
  'console.assign_offline_disabled':
    'Bezsaistē — piešķiršana nav iespējama, kamēr nav savienojuma',
  // The API's error codes, in Dina's words. `assign_failed` is the fallback:
  // an unmapped code renders this, never the raw code.
  'console.assign_failed': 'Neizdevās piešķirt. Mēģiniet vēlreiz.',
  'console.assign_error_ride_not_found': 'Brauciens vairs neeksistē',
  'console.assign_error_driver_not_found': 'Šoferis nav atrasts',
  'console.assign_error_driver_not_approved':
    'Šoferis nav apstiprināts — piešķirt nevar',
  'console.assign_error_licence_invalid':
    'Piešķirt nevar: trūkst derīgu šofera licences datu, auto licences kartītes vai pārvadātāja licences, pārvadātājs nav aktīvs, vai arī šofera auto ir noraidīts vai gaida apstiprinājumu',
  'console.assign_error_ride_not_assignable':
    'Brauciens jau ir piešķirts vai atcelts — saraksts atjaunosies pats',
  'console.assign_error_ride_already_assigned':
    'Brauciens jau ir piešķirts citam šoferim',
  'console.assign_error_ride_not_reassignable':
    'Šo braucienu vairs nevar piešķirt atkārtoti — šoferis jau ir klāt vai brauc',
  'console.assign_error_ride_not_cancellable':
    'Šo braucienu vairs nevar atcelt — tas jau ir beidzies vai atcelts',
  'console.assign_error_ride_moved_on':
    'Brauciena statuss mainījās — saraksts atjaunosies pats',
  'console.cancel_ride': 'Atcelt braucienu',
  'console.cancel_title': 'Atcelt braucienu',
  'console.cancel_reason': 'Piezīme (nav obligāta)',
  'console.cancel_confirm': 'Atcelt braucienu',
  'console.cancel_keep': 'Nē, atstāt',
  'console.cancel_failed': 'Neizdevās atcelt. Mēģiniet vēlreiz.',
  // Zone grid + cascade strip (#19 Phase C).
  'console.zone_col_zone': 'Zona',
  'console.zone_col_mode': 'Režīms',
  'console.zone_col_queue': 'Rinda',
  'console.zone_queue_mode': 'Rindas kārtībā',
  'console.zone_queue_mode_off': 'Bez rindas',
  'console.zone_queue_position': 'Vieta rindā {position}',
  'console.zone_time': '{minutes} min zonā',
  'console.cascade_offered_to': 'Piedāvāts: {driver}',
  'console.cascade_next': 'Nākamais: {driver}',
  'console.cascade_attempts': 'Mēģinājumi: {count}',
  'console.cascade_unheld': 'Neviens netur',
  // "Why this driver" (#19 Phase C). NOT under `console.` — the driver app
  // (#15) renders these same keys, and the whole point of composing them once
  // in `explainAssignment` is that Dina and the driver read one sentence.
  // «zonā» is time in the QUEUE, not time since the driver's last job.
  'explain.geozone_queue':
    '{zone} rinda #{position} · zonā {minutes} min · {eta} min attālumā',
  'explain.auto_match': 'Tuvākais · {eta} min attālumā',
  'explain.dispatcher': 'Dispečera izvēle',
  'explain.eta_only': '{eta} min attālumā',
  // Phone orders (#19). The keyboard-first booking form: Dina takes the order
  // while the caller is still speaking, so every label here is read at a
  // glance, not studied.
  'console.new_order': 'Jauns pasūtījums',
  'console.new_order_hotkey': 'Jauns pasūtījums (⌥N)',
  'console.new_order_title': 'Jauns pasūtījums pa tālruni',
  'console.caller_phone': 'Zvanītāja tālrunis',
  'console.caller_name': 'Vārds (nav obligāts)',
  'console.caller_known_name': 'Vārds: {name}',
  'console.caller_lookup_none': 'Jauns zvanītājs',
  'console.caller_lookup_failed': 'Neizdevās atrast zvanītāju',
  'console.caller_searching': 'Meklē…',
  'console.recent_jobs': 'Pēdējie braucieni',
  'console.recent_job_reuse': 'Izmantot: {from} → {to}',
  'console.venues': 'Iestādes',
  'console.venues_empty': 'Nav saglabātu iestāžu',
  'console.venue_pick': 'Izvēlēties {name}',
  'console.pickup': 'Izbraukšanas vieta',
  'console.destination': 'Galamērķis',
  'console.note': 'Piezīme šoferim (nav obligāta)',
  'console.payment_method': 'Apmaksa',
  'console.payment_card_sms': 'Ar karti — zvanītājs maksā ar saiti SMS ziņā',
  'console.book': 'Pasūtīt',
  'console.booking_submitting': 'Pasūta…',
  'console.booking_created': 'Pasūtījums izveidots',
  'console.booking_close': 'Aizvērt',
  'console.booking_options': 'Iekāpšana',
  'console.option_pickup_pin': 'PIN kods',
  'console.option_pickup_pin_hint':
    'Zvanītājs saņems PIN īsziņā, kad auto būs klāt.',
  'console.option_announce_arrival': 'Šoferis pieteiksies balsī',
  'console.option_announce_arrival_hint':
    'Ieradies šoferis izkāps un skaļi pateiks „Sakta”.',
  // The address combobox. `address_offline` is the offline rule in words: the
  // typed text is KEPT, the order simply cannot be sent yet.
  'console.address_search_hint': 'Ierakstiet ielu un mājas numuru',
  'console.address_searching': 'Meklē adreses…',
  'console.address_no_results': 'Nav atrastu adrešu',
  'console.address_failed': 'Adrešu meklēšana nedarbojas',
  'console.address_offline':
    'Bezsaistē — adresi saglabāsim, bet pasūtīt varēs pēc savienojuma',
  'console.address_unresolved': 'Izvēlieties adresi no saraksta',
  'console.address_expired': 'Adrese ir novecojusi — izvēlieties to no jauna',
  // Booking errors, in Dina's words. `booking_failed` is the fallback: an
  // unmapped code renders this, never the raw code.
  'console.booking_failed': 'Neizdevās pasūtīt. Mēģiniet vēlreiz.',
  'console.booking_offline_disabled':
    'Bezsaistē — pasūtīt nevar, kamēr nav savienojuma',
  'console.booking_error_phone_belongs_to_staff':
    'Šis numurs pieder šoferim vai dispečeram',
  'console.booking_error_too_many_requests':
    'Pārāk daudz pasūtījumu pēc kārtas — mēģiniet pēc {retry} s',
  // Driver app (#14). `push.*` are the server-sent nudge; everything under
  // `driver.*` is rendered by apps/driver, and the api also pushes
  // `driver.error.licence_invalid` (#364). Error keys are the api's snake
  // codes verbatim, so a screen renders `driver.error.<code>` and falls back
  // to `driver.error.generic` for one it has never met.
  'push.offline_nudge_title': 'Sakta Cab',
  'push.offline_nudge_body':
    'Jūs esat bezsaistē. Atveriet lietotni, lai atkal saņemtu braucienus.',
  'driver.login.title': 'Šofera pieslēgšanās',
  'driver.login.phone_label': 'Tālruņa numurs',
  'driver.login.send_code': 'Sūtīt kodu',
  'driver.verify.title': 'Apstiprinājuma kods',
  'driver.verify.hint': 'Kods nosūtīts uz {phone}',
  'driver.verify.code_label': 'Kods',
  'driver.verify.resend': 'Sūtīt vēlreiz',
  'driver.verify.resend_in': 'Sūtīt vēlreiz pēc {seconds} s',
  'driver.error.invalid_or_expired_code': 'Nepareizs vai novecojis kods',
  'driver.error.resend_too_soon': 'Kods jau nosūtīts — pagaidiet brīdi',
  'driver.error.too_many_requests':
    'Pārāk daudz mēģinājumu — mēģiniet pēc stundas',
  'driver.error.sms_delivery_failed':
    'Neizdevās nosūtīt SMS. Mēģiniet vēlreiz.',
  'driver.error.session_expired':
    'Sesija ir beigusies. Pieslēdzieties vēlreiz.',
  'driver.error.vehicle_required': 'Lai ietu tiešsaistē, pievienojiet auto.',
  'driver.error.driver_on_ride': 'Jūs pašlaik izpildāt braucienu.',
  'driver.error.driver_not_approved':
    'Jūsu profils pašlaik nav apstiprināts darbam.',
  'driver.error.licence_invalid':
    'Jūsu licence, auto licences kartīte vai pārvadātājs nav derīgs, vai arī auto ir noraidīts vai gaida apstiprinājumu. Sazinieties ar dispečeru.',
  'driver.error.plate_taken': 'Šī numura zīme jau ir reģistrēta.',
  'driver.loading': 'Ielādē…',
  'driver.error.offline': 'Nav savienojuma ar serveri.',
  'driver.error.generic': 'Kaut kas nogāja greizi. Mēģiniet vēlreiz.',
  'driver.error.invalid_field': 'Pārbaudiet šo lauku',
  'driver.action.retry': 'Mēģināt vēlreiz',
  'driver.action.continue': 'Turpināt',
  'driver.action.save': 'Saglabāt',
  'driver.action.done': 'Gatavs',
  'driver.action.open_settings': 'Atvērt iestatījumus',
  'driver.action.skip': 'Izlaist',
  'driver.action.sign_out': 'Iziet',
  'driver.action.add_vehicle': 'Pievienot auto',
  'driver.profile.title': 'Jūsu profils',
  'driver.profile.languages': 'Valodas, kurās runājat',
  'driver.profile.female_driver': 'Esmu šofere (sieviete)',
  'driver.vehicle.title': 'Jūsu auto',
  'driver.vehicle.plate': 'Numura zīme',
  'driver.vehicle.make': 'Marka',
  'driver.vehicle.model': 'Modelis',
  'driver.vehicle.year': 'Izlaiduma gads',
  'driver.vehicle.seats': 'Pasažieru vietas',
  'driver.vehicle.child_seat': 'Ir bērnu sēdeklītis',
  'driver.documents.title': 'Dokumenti',
  'driver.documents.body':
    'Dokumentus pārbaudīsim klātienē pirms pirmās maiņas. Šobrīd nekas nav jāaugšupielādē.',
  'driver.home.go_online': 'Iet tiešsaistē',
  'driver.home.go_offline': 'Iet bezsaistē',
  'driver.home.status_online': 'Tiešsaistē',
  'driver.home.status_offline': 'Bezsaistē',
  // Label form («Braucieni: 7»), not «7 braucieni» — sidesteps LV plural
  // forms; logged in .claude/references/ui-decisions.md.
  'driver.home.today': 'Norēķināts šodien: {amount} · Braucieni: {rides}',
  'driver.home.last_fix': 'Pēdējā pozīcija pirms {seconds} s',
  'driver.home.queued': 'Rindā: {count}',
  'driver.home.pill_live': 'Tiešraide',
  'driver.home.pill_reconnecting': 'Atjaunojas…',
  'driver.home.pill_offline': 'Nav savienojuma',
  'driver.home.marked_offline': 'Serveris jūs atzīmēja kā bezsaistē {time}',
  'driver.home.vehicle': 'Auto: {plate}',
  'driver.permission.foreground_denied':
    'Bez piekļuves atrašanās vietai nevar iet tiešsaistē.',
  'driver.permission.background_title': 'Atrašanās vieta fonā',
  'driver.permission.background_body':
    'Iestatījumos izvēlieties «Atļaut vienmēr», lai pozīcija tiktu sūtīta arī ar bloķētu ekrānu.',
  'driver.permission.battery_title': 'Akumulatora optimizācija',
  'driver.permission.battery_body':
    'Izslēdziet akumulatora optimizāciju šai lietotnei, lai pozīcija tiktu sūtīta arī fonā.',
  'driver.foreground_service.title': 'Sakta Cab — tiešsaistē',
  'driver.foreground_service.body': 'Pozīcija tiek sūtīta dispečeram.',
  // Each language's own name in that language — identical in all catalogs.
  'driver.lang.lv': 'Latviešu',
  'driver.lang.ru': 'Русский',
  'driver.lang.en': 'English',
  // Offer card, active ride, earnings (#15). `push.offer_*` is the api's
  // copy for the offer push; the `{amount}` there is the driver's NET.
  'push.offer_title': 'Jauns brauciens',
  'push.offer_body': 'Jūs saņemat {amount}. Atveriet, lai pieņemtu.',
  // #17's rider arrival push — the ONLY arrival signal a backgrounded app
  // rider gets, since #135 stopped their `driver_arrived` SMS. The body
  // carries the plate for the same reason the SMS did: it is what the rider
  // matches at the kerb, and a push they must open the app to act on is a
  // push that failed. Deliberately the same wording as `sms.driver_arrived`
  // so the two channels cannot drift into saying different things.
  'push.rider_arrived_title': 'Auto ir klāt',
  'push.rider_arrived_body': 'Jūsu taksometrs ({plate}) ir klāt.',
  // A cancel whose reason the rider may read (#326); `{reason}` as on the screen.
  'push.rider_cancelled_by_driver_title': 'Šoferis atcēla braucienu',
  'push.rider_cancelled_title': 'Brauciens ir atcelts',
  'push.rider_cancelled_body': 'Iemesls: {reason}',
  // No driver for one or more cars of an order (#22): the first body while
  // another car has a driver, the second when none does. The second title when
  // every car of the order is cancelled and none was carried.
  'push.rider_order_cars_missing_title': 'Ne visi auto ir atrasti',
  'push.rider_order_no_car_title': 'Neviens auto nav atrasts',
  'push.rider_order_cars_missing_body':
    'Trūkst auto: {count}. Pārējie auto joprojām ir ceļā.',
  'push.rider_order_cars_missing_rebook_body':
    'Trūkst auto: {count}. Varat pasūtīt atsevišķi.',
  'push.announce_requested_title': 'Pasažieris jūs meklē',
  'push.announce_requested_body': 'Izkāpiet un skaļi sauciet „Sakta”.',
  'driver.offer.title': 'Jauns brauciens',
  'driver.offer.fare': 'Cena {amount}',
  'driver.offer.you_keep': 'Jūs saņemat {amount} ({pct}%)',
  'driver.offer.pickup': 'Iekāpšana: {address}',
  'driver.offer.destination': 'Galamērķis: {address}',
  'driver.offer.eta': 'Līdz pasažierim ~{minutes} min · {km} km',
  'driver.offer.trip': 'Brauciens ~{minutes} min · {km} km · {rate}/km',
  'driver.offer.payment_card': 'Ar karti',
  'driver.offer.countdown': 'Atlikušas {seconds} s',
  'driver.offer.accept': 'Pieņemt',
  'driver.offer.decline': 'Atteikt',
  'driver.offer.accepting': 'Pieņem…',
  'driver.offer.revoked_taken': 'Braucienu paņēma cits šoferis',
  'driver.offer.revoked_expired': 'Piedāvājuma laiks beidzās',
  'driver.offer.revoked_cancelled': 'Brauciens tika atcelts',
  'driver.offer.a11y_card':
    'Jauns brauciens. Cena {amount}, jūs saņemat {net}.',
  // Kept separate and appended LAST: the card is one accessible node, so the
  // instruction must not land before the fare, payment method and addresses.
  'driver.offer.a11y_accept': 'Pieskarieties, lai pieņemtu.',
  // «Rindā: 2. no 5», label form again — the LV ordinal takes a full stop.
  'driver.queue.position': 'Rindā: {position}. no {size} · {zone}',
  'driver.ride.title_accepted': 'Brauciens pieņemts',
  'driver.ride.title_arriving': 'Ceļā pie pasažiera',
  'driver.ride.title_arrived': 'Esat klāt',
  'driver.ride.title_in_progress': 'Brauciens notiek',
  'driver.ride.pin_label': 'Pasažiera PIN kods',
  'driver.ride.step_arriving': 'Braucu pie pasažiera',
  'driver.ride.step_arrived': 'Esmu klāt',
  'driver.ride.step_start': 'Sākt braucienu',
  'driver.ride.step_complete': 'Pabeigt braucienu',
  'driver.ride.navigate_maps': 'Atvērt Google Maps',
  'driver.ride.navigate_waze': 'Atvērt Waze',
  'driver.ride.payment': 'Apmaksa: {method}',
  'driver.ride.payment_changed':
    'Pasažieris nomainīja apmaksas veidu: {method}',
  'driver.ride.released': 'Dispečers nodeva braucienu citam šoferim',
  'driver.ride.cancelled': 'Brauciens atcelts. {reason}',
  'driver.ride.completed_title': 'Brauciens pabeigts',
  'driver.ride.reload': 'Ielādēt vēlreiz',
  'driver.ride.rider_name': 'Pasažieris: {name}',
  'driver.ride.call_rider': 'Zvanīt pasažierim',
  'driver.ride.call_rider_hint': 'Zvana {name}',
  'driver.ride.dispatcher_note': 'Dispečera piezīme',
  'driver.ride.announce_note':
    'Pasažieris lūdz: ierodoties izkāpiet un piesakieties balsī.',
  'driver.ride.announce_prompt_name':
    'Izkāpiet un skaļi sakiet: „Sakta, {name}!”',
  'driver.ride.announce_prompt_destination':
    'Izkāpiet un skaļi sakiet: „Sakta, uz {address}!”',
  'driver.ride.announce_requested':
    'Pasažieris jūs meklē: izkāpiet un skaļi sauciet „Sakta”.',
  'driver.earnings.title': 'Ieņēmumi',
  'driver.earnings.receipt_paid': 'Pasažieris samaksāja: {amount}',
  'driver.earnings.receipt_commission': 'Sakta ({pct}%): {amount}',
  'driver.earnings.receipt_net': 'Jūs saņemat: {amount}',
  'driver.earnings.none_yet': 'Šodien vēl nav norēķinātu braucienu',
  'driver.action.earnings': 'Ieņēmumi',
  'driver.error.offer_not_pending': 'Šis piedāvājums vairs nav aktīvs',
  'driver.error.ride_not_accepted': 'Brauciens vairs nav statusā «pieņemts»',
  'driver.error.ride_not_arriving': 'Brauciens vairs nav statusā «ceļā»',
  'driver.error.ride_not_arrived': 'Brauciens vairs nav statusā «klāt»',
  'driver.error.ride_not_in_progress': 'Brauciens vairs nenotiek',
  'driver.error.ride_transition_conflict':
    'Statuss tikko mainījās. Ielādējiet vēlreiz.',
  'driver.error.ride_not_yours': 'Šis brauciens nav piešķirts jums',
  'driver.error.ride_not_found': 'Brauciens nav atrasts',
  'driver.error.pickup_pin_incorrect': 'Nepareizs PIN kods.',
  'driver.error.pickup_pin_locked': 'PIN bloķēts. Zvaniet dispečerim.',
  ...lvRider,
  ...lvAdmin,
  ...lvReasons,
  ...lvTrips,
  ...lvTripCard,
  ...lvOrders,
} as const;

/**
 * Every user-facing string key in the platform, derived from the LATVIAN
 * catalog above rather than declared by hand — a key with no Latvian copy is
 * not a key, because Latvian is the language the pilot ships in.
 */
export type MessageKey = keyof typeof lv;
