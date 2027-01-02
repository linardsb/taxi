# Rider app — screen-reader walkthrough

The scripted audit the ux-metrics-ledger's Rider row 2 refers to ("audit script
lives in ticket"). Run it end to end **with the screen off or your eyes closed**.
A step that needs a glance is a failed step.

Screen-reader excellence is a launch differentiator for Sakta Cab, not a
fast-follow: blind riders are a named unserved segment (PRD §5, anketa S5-8), and
the two flows that break for them on every incumbent app — map-pin pickup
placement and vehicle identification — are the reason this app has no map on the
critical path at all.

## Result

| Field | Value |
|---|---|
| Run by | **not yet run** |
| Platform | — |
| App / OS version | — |
| Date | — |
| Outcome | **BLOCKED — see below** |

**AC #6 is blocked on hardware, and this file records that rather than
pretending otherwise.** A runbook with no run recorded is not a satisfied
acceptance criterion (plan risk R5).

- **VoiceOver (iOS): not performable on this machine.** The build machine is an
  iMac19,1, which cannot run Tahoe, so Xcode 26.3 is the ceiling; Expo SDK 57
  needs 26.4 to compile `expo-modules-jsi` for iOS. `observed` 2026-08-25.
- **TalkBack (Android): reachable since 2026-09-18.** AVD `sakta224` (set-up in
  `docs/runbooks/driver-device-day.md` §Emulator route) ships TalkBack. The rider
  app has no `eas.json`, so it is built locally: in `apps/rider`, with
  `JAVA_HOME` on the JDK 17 bundle, `ANDROID_HOME`/`ANDROID_SDK_ROOT` on the SDK
  root, `EXPO_PUBLIC_API_URL=http://10.0.2.2:<port>` and `CI=1`, run
  `npx expo run:android` (`BUILD SUCCESSFUL in 12m 50s` cold, `observed`
  2026-09-24). Driving TalkBack from `adb`: the same runbook, §Driving TalkBack.
  Only step 13 has been run so far (2026-09-24, #276). The table above stays
  "not yet run" until every step has.

What ships as the gate instead is the RNTL suite: every assertable property in
the spec below is an automated assertion in `apps/rider/src/**/*.test.tsx`, and
they run on every `pnpm turbo run test`. What they cannot tell you is whether the
result is *pleasant* — that is what this walkthrough is for, and it is owed.

**When hardware exists:** run every step, fill the table above, and record each
step as pass or fail. Record failures as findings, never as "mostly worked".

## Setup

1. `docker compose up -d --wait`, then
   `pnpm --filter @taxi/db migrate && pnpm --filter @taxi/db seed`.
2. `pnpm --filter @taxi/api dev` — the api on 3001 with `StubSmsProvider` bound
   (no `TWILIO_*` set). **The OTP is logged in full** by `auth.otp.stub_sent`;
   that is how you read a code.
3. Set `EXPO_PUBLIC_API_URL` to a host the device can reach —
   `http://10.0.2.2:3001` on an Android emulator, **not** `localhost`.
4. On the emulator: Extended Controls → Location → set a Rīga coordinate
   (the default is Google HQ, which reverse-geocodes to California).
5. Settings → Accessibility → **TalkBack on**. iOS: Settings → Accessibility →
   **VoiceOver on**.
6. `pnpm --filter @taxi/rider dev` and launch.
7. No seed rider row is needed — `SIGNUP_ROLES` includes `'rider'`, so signup is
   self-service.

## Steps

Each step names the gesture, what should be spoken, and the pass condition.

### 1 — Sign in

- **Gesture:** launch the app. Swipe right from the top.
- **Expect to hear:** "Pieslēgšanās, virsraksts" **first** — focus starts on the
  heading, not wherever the reader's cursor happened to be.
- **Do:** type `+37120000001` into the phone field, activate "Sūtīt kodu".
- **Expect:** the verify screen announces "Apstiprinājuma kods, virsraksts", and
  the code field has focus.
- **Do:** read the code from the api log, type it.
- **Pass:** the app lands on the booking screen without a further gesture — the
  sixth digit auto-submits.

### 2 — Booking screen orientation

- **Gesture:** swipe right repeatedly from the top.
- **Expect to hear, in order:** "Kurp dosimies?, virsraksts" → the pickup row →
  the dropoff row → (saved places, if any) → "Auto skaits" → its five radio
  buttons, "Auto skaits: 1" chosen → the payment line → the PIN switch → the
  arrival-announce switch → the name row → "Braucienu vēsture" → "Pasūtīt".
- **Pass:** the pickup row speaks a **street line**, not coordinates, and not
  "unlabelled". Nothing announces as a map, an image or a pin.

### 3 — Enter a destination

- **Gesture:** activate the dropoff row.
- **Expect:** "Galamērķis, virsraksts", then focus in the address field.
- **Do:** type `Brīvības`.
- **Expect to hear:** "Meklē…" from the live region, then the suggestion rows.
- **Pass:** each suggestion reads as **ONE** utterance —
  "Brīvības iela 45, Rīga, Latvija" — not as two separate stops. This is the
  single most-cited audio cost in the research (§1.2).

### 4 — Hear the price

- **Gesture:** activate a suggestion.
- **Expect:** the sheet closes, and the price is **announced without any further
  gesture** — "Cena €8.40".
- **Gesture:** swipe to the quote card.
- **Pass:** it reads as one utterance: total first, breakdown after —
  "Cena €8.40. Pamatlikme €2.00, attālums €5.40, laiks €1.00." Four numbers, one
  stop.

### 5 — Payment

- **Gesture:** swipe to the payment line.
- **Expect to hear:** "Apmaksa: ar karti", as one node (card is the only
  method since #317).
- **Pass:** the line is read once, as one stop, and nothing on it can be
  activated.

### 6 — Book

- **Gesture:** activate "Pasūtīt".
- **Expect:** "Brauciens pieteikts" announced, then
  "Jūsu brauciens, virsraksts" with focus on it.
- **Pass:** the status line speaks "Meklējam auto…" without touching the screen.

### 7 — No drivers (the failure path)

- **Setup:** with no driver app online, book and wait. The deadline is
  "Atcelt nepieņemtu lietotnes pasūtījumu pēc, sekundēs" at `/admin/config`
  (600 s seeded); lower it for a shorter run, and put it back after.
- **Expect after 60 s:** "Vēl meklējam auto." — announced once.
- **Expect after the deadline:** "Brauciens ir atcelts. Iemesls: Šoferis netika
  atrasts" — announced once, with no cancel button, and "Pasūtīt jaunu braucienu" works.
- **Pass:** nothing else is said in between. `dispatch:unclaimed` goes to Dina's
  board, not to the rider (#326).

### 8 — Matched, on the way, under way

**Not yet run.** What the lines below say is proven only by RNTL
(`apps/rider/src/features/ride-status/status-screen.test.tsx`).

- **Setup:** with the driver app online nearby and the pickup-PIN switch off,
  book and accept the ride in the driver app.
- **Expect:** "Auto ir atrasts" announced, with `/book/status` left open.
  While the offer is still on the driver's screen, nothing new is spoken and the
  line stays «Meklējam auto…» (after a minute, «Vēl meklējam auto.»).
- **Pass:** you learn the car was found **without touching the screen**, and only
  once the driver has accepted.

Then the driver's steps (#17):

- **Gesture, in the driver app:** «Braucu pie pasažiera», then «Esmu klāt», then
  «Sākt braucienu».
- **Expect, in the rider app:** «Šoferis ir ceļā», then «Auto ir klāt», then
  «Brauciens ir sācies». After that line there is no «Atcelt braucienu».
- **Pass:** each line is spoken once, without touching the screen.

Then the minutes and the position's time (#17), still not yet run:

- **Gesture:** at «Šoferis ir ceļā», swipe right past the status line; again
  after «Brauciens ir sācies».
- **Expect:** «Šoferis būs klāt pēc ~N min», then «Šofera atrašanās vieta
  atjaunota HH:MM»; after the start, «Galamērķī pēc ~N min». Neither line is
  spoken on its own, however often it changes. At «Auto ir klāt» both are gone.
- **Pass:** you hear the minutes only when you move to them, and the status
  lines are never talked over.
- **Then:** at «Šoferis ir ceļā», open another app for a minute and come back.
  Both lines come back within a few seconds, unspoken. That nothing is read
  meanwhile is proven only by `use-live-tracking.test.tsx`.

### 9 — Reconnect

- **Setup:** with a ride in `requested`, toggle airplane mode for 5 s, then off.
- **Expect:** "Atjaunojam savienojumu…" while down, and the status line recovers
  after — look for a `GET /rides/:rideId` in the api log.
- **Pass:** the screen recovers rather than freezing on a stale line.

### 10 — Permission refused

- **Setup:** reinstall; deny location at the prompt.
- **Expect:** the pickup row reads "Kurp?" and is activatable.
- **Pass:** a booking completes end to end with location permission denied
  outright. No blocking error anywhere.

### 11 — Two taps, measured

- **Setup:** save the dropoff from step 3 (type a label, activate
  "Saglabāt šo adresi"). Force-quit. Reopen.
- **Gesture:** activate the saved row, then "Pasūtīt".
- **Pass:** a booked ride in **two** activations. **Count them and record the
  number in `docs/ux-metrics-ledger.md`** — the ledger takes the measured
  figure, never the plan's.

### 12 — Android live regions (owed from PR #139)

`Banner.tsx`'s docblock states its Android live-region behaviour is `expected`,
never observed: it rests on the region firing for a freshly **mounted** view
rather than only for a content change. If that is wrong, Android has no
announcement at all.

- **Gesture:** on Android with TalkBack, trigger a banner (deny location, or
  force a quote failure by stopping the api).
- **Pass:** the banner text is spoken once — **not twice**, and not zero times.
- **Record the answer here**, and update `Banner.tsx`'s docblock either way. This
  closes PR #139 review finding F47.

### 13 — Pickup PIN (#258, owed by #276)

The PIN's spoken form is proven only by RNTL (`status-screen.test.tsx`: the
label is `Jūsu PIN kods: 0 0 4 2`, the arrival banner carries `PIN: 0 0 4 2`).
No rider device build exists (no `apps/rider/eas.json`), and iOS is behind the
Xcode ceiling, so neither screen reader has heard it.

- **Gesture:** on `/book`, find the «PIN kods iekāpšanai» switch, turn it on,
  book; on `/book/status`, swipe to the PIN line; wait for `arrived`.
- **Pass (TalkBack and VoiceOver):** the switch reads its label, state and hint;
  the PIN line reads four separate digits; the arrival announcement speaks
  «Auto ir klāt. PIN: …» once, digit by digit.
- **Record the answer here** and close the matching leg of #276.

**TalkBack, 2026-09-24** (`d6deaa6`, `sakta224`, lv-LV; TTS input text from the
VERBOSE log, audio not heard):

- Switch ✅: «PIN kods iekāpšanai» · «ieslēgts.» · «Slēdzis. Šoferis ievadīs jūsu PIN pirms brauciena.»
- PIN line: TTS receives «Jūsu PIN kods: 0 0 4 2». Owed: a listen to confirm four digits.
- Arrival ❌: «Auto ir klāt. PIN: 0 0 4 2» shows on screen, and nothing is spoken.
  `Banner`'s live region never fires (`nodeLiveRegion=0` on every event). The fix
  (`announceForAccessibility` on Android too) is #259's T0.
- Address search needs `GOOGLE_MAPS_API_KEY`; without it, book with
  `POST /rides` and open `saktacabrider://book/status?rideId=<id>&orderId=<order id>`.

### 14 — Arrival announce (#259)

The rider asks, per booking, for the driver to get out at the kerb and call
«Sakta» aloud, and can ask again while the car waits.

- **Gesture:** on `/book`, find the «Šoferis pieteiksies balsī» switch (under
  the PIN switch), turn it on, book; on `/book/status`, wait for `arrived`, then
  find «Palūgt šoferi pieteikties» above «Atcelt braucienu» and activate it.
- **Pass (TalkBack and VoiceOver):**
  - the switch is one stop reading its label, state and hint «Ieradies šoferis
    izkāps un skaļi pateiks „Sakta”.»;
  - at `arrived` the status line speaks «Auto ir klāt» once and nothing else is
    added to it;
  - the button reads its label and hint «Šoferis skaļi sauks „Sakta”.»;
  - activating it speaks «Pieprasījums nosūtīts šoferim.» once; activating it
    again inside 20 s speaks «Pārāk daudz mēģinājumu — pagaidiet brīdi»; a
    second activation after that window speaks the confirmation again;
  - after «Sākt braucienu» the button and the confirmation are gone.
- **Not flagged:** a ride booked with the switch off shows no button at `arrived`.

### 15 — Ride history (#17)

**Not yet run.** What each state says is proven only by RNTL
(`apps/rider/src/features/trips/trips-screen.test.tsx`).

- **Setup:** complete one ride as this rider through the driver app. For the
  «Rādīt vairāk» leg the rider needs more than 50 rides that a driver took.
- **Gesture:** on `/book`, activate «Braucienu vēsture»; swipe right to the end
  of the list; activate «Rādīt vairāk»; then «Pasūtīt jaunu braucienu».
- **Pass (TalkBack and VoiceOver):**
  - «Braucienu vēsture, virsraksts» has focus on arrival, and «Braucieni
    sarakstā: 1» is spoken once without a gesture;
  - the ride is **one** stop: date and time, from, to, «Brauciens ir pabeigts»,
    «Cena: €…»; it is not announced as a button;
  - after «Rādīt vairāk» the new count is spoken once. The button is gone after
    the last page: note where the cursor lands;
  - «Pasūtīt jaunu braucienu» returns to the booking screen.
- **Failure leg:** with airplane mode on, open the list: «Nav savienojuma ar
  serveri.» is spoken, and «Mēģināt vēlreiz» speaks it again.

### 16 — Trip card and rules sheet (#326)

Who drives, for which carrier, in which car and at what rates, and the rules and
complaints texts. Proven only by RNTL (`trip-card.test.tsx`,
`status-screen.test.tsx`); no screen reader has heard either.

- **Gesture:** book, and on `/book/status` swipe through the card before a
  driver accepts and again after; then open «Noteikumi un sūdzības», swipe
  through it, and go back once with the button and once with the system back.
- **Pass (TalkBack and VoiceOver):**
  - before a driver, the card's first stop says «Šofera un auto dati vēl nav
    pieejami» and the price;
  - after, it says the driver, the plate letter by letter and the price; then
    each of the nine fields is one stop, both register numbers digit by digit;
  - when the driver accepts, «Auto ir atrasts» is spoken once and the card adds
    nothing to it;
  - the sheet opens on its title, its three sections are reachable as headings,
    and both ways back land on the screen's title without repeating the status.
- **Record the answer here.**

### 17 — Field errors (#16)

A field error (the red line under an input) is announced as «label. error» with
`announceForAccessibility`, not through a live region, which never reaches
TalkBack on this stack (#259 R11). Proven only by RNTL (`TextField.test.tsx`);
no screen reader has heard it on the rider app.

- **Gesture:** on the verify screen, type six wrong digits. On `/book/status`,
  open «Atcelt braucienu» and pick «Cits iemesls», the only rider reason that
  needs a note. A tap on a reason only chooses it; «Apstiprināt atcelšanu» sends
  the cancel. «Cits iemesls» hides the other reasons and opens the note field,
  so moving to another reason from there takes two taps by design: «Cits
  iemesls» again (which also clears the note), then the reason. Leave the note
  empty and activate «Apstiprināt atcelšanu».
- **Pass (TalkBack and VoiceOver):**
  - the tap on «Cits iemesls» sends nothing: the note field opens and takes
    focus (TalkBack may speak the field label rather than «selected»; do not
    fail on that). Move focus up: «Cits iemesls» is the only reason left and is
    read as selected, and «Apstiprināt atcelšanu» is present. The ride is not
    cancelled.
  - after the wrong code, «Kods. Nepareizs vai novecojis kods» is spoken once;
  - after the empty note, «Iemesls, bez vārdiem un tālruņa numuriem. Uzrakstiet
    īsu iemeslu» is spoken once.
- **Fail:** the error is spoken twice. The wrong-code path also clears and
  refocuses the field (`verify-screen.tsx`), and the field's hint is the error,
  so a second reading is possible (`derived`). Verbosity is a cost: record it as
  a finding, with what was heard each time.
- **Record the answer here.**

### 18 — Several cars in one order (#22)

**Not yet run.** Proven only by RNTL (`booking-screen.test.tsx`,
`booking-return.test.tsx`, `status-screen.test.tsx`, `push-registrar.test.tsx`,
`order-switch.test.tsx`); no screen reader has heard the picker or the list of
cars.

- **Setup:** two drivers online, so that one car of three finds no driver; a
  third driver ready to go online later.
- **Gesture:** on `/book`, activate «Auto skaits: 3», search for a destination,
  then search for another pickup. Activate «Auto skaits: 2», then «Auto skaits:
  3» again, and book. On `/book/status`, swipe through the list of cars, activate
  the second car's row, and go back to the first. Wait for the third car to end
  without a driver, activate «Pasūtīt citu auto», then go back. Put the third
  driver online, activate «Pasūtīt citu auto» again and book one car. With the
  new order in front, let the first order's first driver mark the arrival, tap
  the push it brings, then go back twice. On the first order, activate «Rādīt
  citu pasūtījumu», then activate it again. Cancel the second car.
- **Pass (TalkBack and VoiceOver):**
  - each count is one stop, a radio button that says «Auto skaits: …» and
    whether it is chosen; with a price on screen, each new count speaks the
    order's new price once;
  - after each search «Auto skaits: 3» is still chosen and the price spoken is
    for three cars;
  - the price card is one stop: the total, then what one car costs;
  - each car's row is one stop, «Auto 2: …», and the shown car's row says it is
    selected; activating a row leaves the cursor on it and speaks that car's
    status once;
  - a change of a car that is not shown is spoken once, with its number;
  - the car with no driver is spoken once as «Trūkst auto: 1…», and nothing
    says that a driver is being looked for again;
  - behind `/book` the status screen is silent; going back lands on «Jūsu
    pasūtījums» and repeats nothing already spoken;
  - the push opens the first order; the first "back" returns to the new order,
    with its own status and cancel, and the second to the first order;
  - «Rādīt citu pasūtījumu» opens the other order with its own status, PIN line
    and cancel; the cursor lands on its title and its status is spoken once;
    activated again, it returns to the first order;
  - the cancel sheet says «Tiks atcelts tikai auto 2.», and afterwards the rider
    is still on the order.
- **Record the answer here.**

### 19 — Share trip (#17)

**Not yet run.** Proven only by RNTL (`status-screen.test.tsx`); no screen
reader has heard the button or the share sheet.

- **Setup:** a booked ride with a driver assigned; a messaging app on the phone.
- **Gesture:** on `/book/status`, swipe to «Dalīties ar braucienu» and activate
  it. Close the share sheet without sending. Activate it again and send the link
  to yourself; open the link. Let the driver complete the ride.
- **Pass (TalkBack and VoiceOver):**
  - the button is one stop, a button that says «Dalīties ar braucienu» and the
    hint «Ļauj kādam citam sekot braucienam»;
  - the system share sheet opens and its own controls are read;
  - after closing it the cursor is back on `/book/status`, and the screen works
    as before;
  - the sent message reads «Seko manam braucienam:» and a link that opens this
    car's tracking page;
  - once the ride has ended the button is gone.
- **Record the answer here.**
