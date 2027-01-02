/**
 * The rider app's Latvian keys, split out of `lv.ts` when #269 pushed it past
 * the 500-line cap. Spread into `lv` last, so `MessageKey` is unchanged.
 */
export const lvRider = {
  // `rider.*` is rendered by apps/rider (#16). Error keys are the api's snake
  // codes verbatim, so a screen renders `rider.error.<code>` and falls back to
  // `rider.error.generic` for one it has never met — the same contract the
  // `driver.error.*` block carries. The set is enumerated from api source, not
  // discovered at runtime: a missing key renders `generic`, which hides the
  // real cause from the one rider who most needs to hear it.
  //
  // Labels are AUDIO-LEAN by rule (`docs/research/rider-ux-evidence.md` §1.2):
  // no "button" suffix — the role says it — and no hint that repeats the label.
  // Blind riders consume audio at up to 3× speed and every extra word is a cost.
  'rider.loading': 'Ielādē…',
  'rider.login.title': 'Pieslēgšanās',
  'rider.login.phone_label': 'Tālruņa numurs',
  'rider.login.send_code': 'Sūtīt kodu',
  'rider.verify.title': 'Apstiprinājuma kods',
  'rider.verify.hint': 'Kods nosūtīts uz {phone}',
  'rider.verify.code_label': 'Kods',
  'rider.verify.resend': 'Sūtīt vēlreiz',
  'rider.verify.resend_in': 'Sūtīt vēlreiz pēc {seconds} s',
  'rider.book.title': 'Kurp dosimies?',
  'rider.book.pickup_label': 'Iekāpšanas vieta',
  'rider.book.dropoff_label': 'Galamērķis',
  'rider.book.use_current_location': 'Izmantot pašreizējo atrašanās vietu',
  'rider.book.where_to': 'Kurp?',
  // Distinct from `where_to` on purpose: with location refused BOTH rows fall
  // back to their empty copy, and a screen reader reading «Kurp?» twice, told
  // apart only by a trailing «Iekāpšanas vieta»/«Galamērķis», is two rows a
  // rider cannot tell apart.
  'rider.book.pickup_empty': 'Kur jūs uzņemt?',
  'rider.book.saved_header': 'Saglabātās adreses',
  'rider.book.save_address': 'Saglabāt šo adresi',
  'rider.book.save_prompt': 'Adreses nosaukums',
  'rider.book.retry_in': 'Mēģiniet vēlreiz pēc {seconds} s',
  'rider.book.retry': 'Mēģināt vēlreiz',
  'rider.book.searching': 'Meklē…',
  'rider.book.no_results': 'Nekas nav atrasts',
  // Location refused is an ORDINARY outcome (D7), not a failure — so it does
  // not get `rider.error.generic`, which tells the rider the app broke and
  // invites a retry that will fail identically.
  'rider.book.location_unavailable':
    'Atrašanās vieta nav pieejama — ievadiet adresi',
  'rider.book.min_chars': 'Ievadiet vismaz {count} rakstzīmes',
  'rider.book.quote_total': 'Cena {total}',
  'rider.book.quote_breakdown':
    'Pamatlikme {base}, attālums {distance}, laiks {time}',
  // Several cars in one order (#22). Counts follow a colon, as in `results_count`.
  'rider.book.cars_label': 'Auto skaits',
  'rider.book.cars_option': 'Auto skaits: {count}',
  'rider.book.quote_cars':
    'Auto: {count}, katrs {price}. Par katru auto maksa atsevišķi.',
  'rider.book.payment_label': 'Apmaksa',
  'rider.book.payment_card': 'Ar karti',
  'rider.book.payment_a11y': 'Apmaksa: ar karti',
  'rider.book.pickup_pin': 'PIN kods iekāpšanai',
  'rider.book.pickup_pin_hint': 'Šoferis ievadīs jūsu PIN pirms brauciena.',
  'rider.book.announce_arrival': 'Šoferis pieteiksies balsī',
  'rider.book.announce_arrival_hint':
    'Ieradies šoferis izkāps un skaļi pateiks „Sakta”.',
  'rider.book.name_row': 'Vārds vadītājam: {name}',
  'rider.book.name_row_empty': 'Vārds vadītājam: nav norādīts',
  'rider.book.name_row_hint': 'Atver vārda iestatījumu',
  'rider.book.confirm': 'Pasūtīt',
  'rider.book.confirming': 'Pasūta…',
  'rider.name.title': 'Kā vadītājs jūs uzrunās?',
  'rider.name.hint':
    'Vadītājs redz šo vārdu un pasaka to, kad piebrauc. Nav obligāti.',
  'rider.name.label': 'Vārds',
  'rider.name.save': 'Saglabāt',
  'rider.name.remove': 'Noņemt vārdu',
  'rider.name.saved': 'Vārds saglabāts',
  'rider.name.removed': 'Vārds noņemts',
  'rider.address.title_pickup': 'Iekāpšanas vieta',
  'rider.address.title_dropoff': 'Galamērķis',
  'rider.address.search_label': 'Adrese',
  // «Atrasti: 8», not «8 rezultāti»: LV, RU and EN all decline the noun by
  // count and the catalog has no plural machinery, so the number goes last and
  // agrees with nothing.
  'rider.address.results_count': 'Atrasti: {count}',
  'rider.status.title': 'Jūsu brauciens',
  'rider.status.searching': 'Meklējam auto…',
  // This line never says "no drivers found": the dispatcher's board owns that
  // alert (`dispatch:unclaimed`), and a rider told the search failed cancels a
  // ride that is still being worked. A search that does end is a cancelled ride
  // with its reason (#326).
  'rider.status.still_searching': 'Vēl meklējam auto.',
  'rider.status.matched': 'Auto ir atrasts',
  'rider.status.arriving': 'Šoferis ir ceļā',
  // «klāt», not «atbraucis»: the driver is AT the pickup point now, which is
  // the one thing this line has to mean. #135 stops the arrival SMS for app
  // bookings, so this line and #17's push (`push.rider_arrived_*`) are the app
  // rider's only arrival signals.
  'rider.status.arrived': 'Auto ir klāt',
  'rider.status.arrived_pin': 'Auto ir klāt. PIN: {pin}',
  'rider.status.pin': 'Jūsu PIN kods: {pin}',
  'rider.status.eta_pickup': 'Šoferis būs klāt pēc ~{eta} min',
  'rider.status.eta_destination': 'Galamērķī pēc ~{eta} min',
  'rider.status.eta_pickup_under_minute':
    'Šoferis būs klāt nepilnas minūtes laikā',
  'rider.status.eta_destination_under_minute':
    'Galamērķī nepilnas minūtes laikā',
  'rider.status.position_at': 'Šofera atrašanās vieta atjaunota {time}',
  'rider.status.share': 'Dalīties ar braucienu',
  'rider.status.share_hint': 'Nosūta saiti, kurā var sekot braucienam',
  'rider.status.share_message': 'Seko manam braucienam: {link}',
  'rider.status.request_announce': 'Palūgt šoferi pieteikties',
  'rider.status.request_announce_hint': 'Šoferis skaļi sauks „Sakta”.',
  'rider.status.announce_sent': 'Pieprasījums nosūtīts šoferim.',
  'rider.status.in_progress': 'Brauciens ir sācies',
  'rider.status.cancelled': 'Brauciens ir atcelts',
  'rider.status.cancelled_with_reason':
    'Brauciens ir atcelts. Iemesls: {reason}',
  // `{reason}` is a `reason.driver_*` label (#326, MK 541 p. 7.3).
  'rider.status.cancelled_by_driver':
    'Šoferis atcēla braucienu. Iemesls: {reason}',
  'rider.status.completed': 'Brauciens ir pabeigts',
  'rider.status.cancel': 'Atcelt braucienu',
  // The only control a FINISHED ride can offer. `/book/status` is reached by
  // `router.replace`, so there is no back entry to fall through to.
  'rider.status.book_again': 'Pasūtīt jaunu braucienu',
  'rider.status.reconnecting': 'Atjaunojam savienojumu…',
  // The Android notification channel's user-visible name (#17) — it appears
  // in system settings, where a rider can mute it. Named for what it carries,
  // not for the app, so muting it is an informed choice.
  'rider.push.channel_name': 'Paziņojumi par braucienu',
  'rider.order.title': 'Jūsu pasūtījums',
  'rider.order.car': 'Auto {number}: {status}',
  'rider.order.pending': 'Auto skaits: {count}. Meklējam šoferus.',
  'rider.order.active': 'Auto skaits: {count}. Pasūtījums tiek izpildīts.',
  'rider.order.completed': 'Auto skaits: {count}. Pasūtījums ir pabeigts.',
  'rider.order.cancelled': 'Auto skaits: {count}. Pasūtījums ir atcelts.',
  // #22. `missing` states what the rider can do and blames no driver: a car may
  // also be missing because a driver cancelled it.
  'rider.order.missing':
    'Trūkst auto: {count}. Jaunu auto automātiski nemeklēsim; varat to pasūtīt atsevišķi.',
  'rider.order.book_another': 'Pasūtīt citu auto',
  // Another of the rider's orders with a car still coming (#22).
  'rider.order.switch': 'Rādīt citu pasūtījumu',
  'rider.order.cancel_car': 'Atcelt auto {number}',
  'rider.order.cancel_consequence': 'Tiks atcelts tikai auto {number}.',
  'rider.a11y.quote_arrived': 'Cena {total}',
  'rider.a11y.quote_failed': 'Cenu neizdevās aprēķināt',
  'rider.a11y.ride_requested': 'Brauciens pieteikts',
  'rider.error.too_many_requests': 'Pārāk daudz mēģinājumu — pagaidiet brīdi',
  'rider.error.ride_not_arrived': 'Brauciens vairs negaida iekāpšanu.',
  'rider.error.announce_not_requested':
    'Šim braucienam pieteikšanās nav pasūtīta.',
  'rider.error.idempotent_request_in_progress':
    'Pieteikums vēl tiek apstrādāts…',
  'rider.error.scheduled_in_past': 'Norādītais laiks jau ir pagājis',
  'rider.error.place_not_found':
    'Šī adrese vairs nav pieejama — meklējiet vēlreiz',
  'rider.error.invalid_or_expired_code': 'Nepareizs vai novecojis kods',
  'rider.error.resend_too_soon': 'Kods jau nosūtīts — pagaidiet brīdi',
  'rider.error.sms_delivery_failed':
    'Kodu neizdevās nosūtīt. Mēģiniet vēlreiz.',
  'rider.error.session_expired': 'Sesija ir beigusies. Pieslēdzieties vēlreiz.',
  'rider.error.invalid_field': 'Pārbaudiet šo lauku',
  'rider.error.offline': 'Nav savienojuma ar serveri.',
  'rider.error.generic': 'Kaut kas nogāja greizi. Mēģiniet vēlreiz.',
} as const;
