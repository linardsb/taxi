/**
 * `4821` → `4 8 2 1`, so a screen reader says four digits rather than «četri
 * tūkstoši astoņi simti…» — and a rider reads it out the same way (#258). The
 * rider app's status screen and trip card and the public tracking page's trip
 * card speak the PIN, the plate and the register numbers with it (#326).
 */
export function spaced(code: string): string {
  return code.split('').join(' ');
}
