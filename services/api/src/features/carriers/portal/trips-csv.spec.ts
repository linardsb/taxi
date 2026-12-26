import type { CarrierTrip } from '@taxi/shared';
import { tripsCsv } from './trips-csv';

const BOM = '\uFEFF';
const CRLF = '\r\n';

const LV_HEADER =
  'Brauciena ID,Datums,Laiks,Šoferis,Statusa kods,Statuss,Iemesla kods,Iemesls,Rajons,Cena';
const RU_HEADER =
  'ID поездки,Дата,Время,Водитель,Код статуса,Статус,Код причины,Причина,Район,Стоимость';

const ID = '00000000-0000-4000-8000-000000000001';

const trip = (over: Partial<CarrierTrip> = {}): CarrierTrip => ({
  id: ID,
  day: '2026-06-15',
  time: '10:30',
  status: 'provided',
  reasonCode: null,
  pickupArea: 'Rīgas centrs',
  fareCents: 1250,
  driverId: '00000000-0000-4000-8000-0000000000d1',
  driverName: 'Jānis Bērziņš',
  ...over,
});

/** The file's one data line, without the BOM, the header or the final CRLF. */
const onlyRow = (csv: string) => {
  const lines = csv.split(CRLF);
  expect(lines).toHaveLength(3);
  expect(lines[2]).toBe('');
  return lines[1]!;
};

describe('tripsCsv (#323)', () => {
  it('writes a BOM, the header, one CRLF line per trip and a final CRLF (expected)', () => {
    const refused = trip({
      status: 'refused',
      reasonCode: 'decline_too_far',
      pickupArea: null,
    });

    expect(tripsCsv([trip(), refused], 'lv')).toBe(
      [
        `${BOM}${LV_HEADER}`,
        `${ID},2026-06-15,10:30,Jānis Bērziņš,provided,Veikts,,,Rīgas centrs,€12.50`,
        `${ID},2026-06-15,10:30,Jānis Bērziņš,refused,Atteikts,decline_too_far,Pārāk tālu,,€12.50`,
        '',
      ].join(CRLF),
    );
  });

  it('prints the no-name label for a driver with no name (edge)', () => {
    expect(onlyRow(tripsCsv([trip({ driverName: null })], 'en'))).toBe(
      `${ID},2026-06-15,10:30,No name,provided,Provided,,,Rīgas centrs,€12.50`,
    );
  });

  it('T33: escapes a would-be formula with a leading quote, and quotes a field with a quote, comma or line break (failure — CSV injection)', () => {
    const driverCell = (driverName: string) =>
      onlyRow(tripsCsv([trip({ driverName })], 'lv')).split(',')[3];
    const csvOf = (over: Partial<CarrierTrip>) =>
      onlyRow(tripsCsv([trip(over)], 'lv'));

    expect(csvOf({ driverName: '=HYPERLINK("x")' })).toBe(
      `${ID},2026-06-15,10:30,"'=HYPERLINK(""x"")",provided,Veikts,,,Rīgas centrs,€12.50`,
    );
    expect(driverCell('+371')).toBe("'+371");
    expect(driverCell('-1')).toBe("'-1");
    expect(driverCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(driverCell('\tx')).toBe("'\tx");
    // A leading CR is both: escaped, then quoted for the line break.
    expect(csvOf({ driverName: '\rx' })).toContain(`,"'\rx",`);
    // Only the first character counts.
    expect(driverCell('Anna=Liepa')).toBe('Anna=Liepa');

    expect(csvOf({ driverName: 'Bērziņš, Jānis' })).toBe(
      `${ID},2026-06-15,10:30,"Bērziņš, Jānis",provided,Veikts,,,Rīgas centrs,€12.50`,
    );
    expect(csvOf({ pickupArea: 'Vecrīga\nCentrs' })).toBe(
      `${ID},2026-06-15,10:30,Jānis Bērziņš,provided,Veikts,,,"Vecrīga\nCentrs",€12.50`,
    );
    expect(csvOf({ pickupArea: 'Ziepniek"kalns' })).toBe(
      `${ID},2026-06-15,10:30,Jānis Bērziņš,provided,Veikts,,,"Ziepniek""kalns",€12.50`,
    );
  });

  it('T34: an empty list is the BOM, the RU header and one CRLF (edge)', () => {
    expect(tripsCsv([], 'ru')).toBe(`${BOM}${RU_HEADER}${CRLF}`);
  });
});
