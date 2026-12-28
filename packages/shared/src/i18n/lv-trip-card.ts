/**
 * The rider's trip card and the rules sheet (#326), split out of `lv.ts` like
 * `lvTrips` and spread into `lv`, so `MessageKey` covers them. `rider.rules.*`
 * is the law-only draft Linards approved on 2026-12-28, word for word; a lawyer
 * reviews it with G6 before the pilot.
 */
export const lvTripCard = {
  'rider.trip.title': 'Brauciena dati',
  'rider.trip.summary': 'Šoferis {driver}, auto numurs {plate}',
  'rider.trip.no_driver': 'Šofera un auto dati vēl nav pieejami',
  'rider.trip.failed': 'Brauciena datus neizdevās ielādēt. Mēģinām vēlreiz.',
  'rider.trip.unknown': 'nav norādīts',
  'rider.trip.carrier': 'Pārvadātājs',
  'rider.trip.carrier_number': 'Pārvadātāja reģistrācijas numurs',
  'rider.trip.driver': 'Šoferis',
  'rider.trip.driver_number': 'Numurs taksometru vadītāju reģistrā',
  'rider.trip.plate': 'Auto numurs',
  'rider.trip.price': 'Cena',
  'rider.trip.rates': 'Tarifs',
  'rider.trip.rates_value':
    'Pamatlikme {base}, {km} par km, {minute} par minūti, ne mazāk kā {minimum}. Bez piemaksām.',
  'rider.rules.title': 'Noteikumi un sūdzības',
  'rider.rules.passengers_title': 'Pasažieri un bagāža',
  'rider.rules.luggage':
    'Līdzi varat ņemt bagāžu, ja tās izmēri un īpašības ļauj to droši pārvadāt šajā auto.',
  'rider.rules.refusal':
    'Pārvadātājs var atteikties vest citu bagāžu. Tas var neuzņemt vai izsēdināt pasažieri, kas pārkāpj pārvadāšanas noteikumus vai sabiedrisko kārtību.',
  'rider.rules.liability':
    'Pasažieris un pārvadātājs atbild par nodarītajiem zaudējumiem likumā noteiktajā kārtībā.',
  'rider.rules.complaints_title': 'Sūdzības',
  'rider.rules.complaints':
    'Sūdzību sūtiet uz {email}. Norādiet vārdu, uzvārdu, adresi, kontaktinformāciju, datumu un prasījumu. Atbildēsim 15 darbdienu laikā.',
  'rider.rules.complaints_unavailable':
    'Sūdzību e-pasta adrese vēl nav ielādēta.',
  'rider.rules.disputes_title': 'Strīdu risināšana ārpus tiesas',
  'rider.rules.disputes_ptac':
    'Ja mūsu atbilde jūs neapmierina vai to nesaņemat, gada laikā pēc sūdzības varat vērsties Patērētāju tiesību aizsardzības centrā (PTAC): www.ptac.gov.lv, +371 65452554.',
  'rider.rules.disputes_commission':
    'Ja PTAC palīdzība nedod rezultātu, strīdu var izskatīt Patērētāju strīdu risināšanas komisija, ja brauciens maksāja vairāk nekā 20 eiro: www.ptac.gov.lv/lv/pateretaju-stridu-risinasanas-komisija. Varat vērsties arī tiesā.',
} as const;
