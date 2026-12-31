/** Marks the element the pointer goes to and presses during this beat. */
export function press(now: boolean) {
  return now ? { 'data-press': '' } : {};
}

export const PEOPLE = {
  asha: 'Asha Menon',
  ravi: 'Ravi Kumar',
  meera: 'Meera Nair',
  arjun: 'Arjun Das',
} as const;
