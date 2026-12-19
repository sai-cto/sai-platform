import { raw } from './html';

const icon = (paths: string, size = 20, stroke = 1.5) => raw(`<svg aria-hidden="true" width="${size}" height="${size}" viewBox="1.500 1.500 17 17" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`);

export const icons = (stroke: number) => ({
  search: icon('<circle cx="8.6" cy="8.6" r="5.6"/><path d="m12.8 12.8 4.7 4.7"/>', 20, stroke),
  person: icon('<circle cx="10" cy="6.2" r="3.4"/><path d="M3.2 17.5v-.8a4.6 4.6 0 0 1 4.6-4.6h4.4a4.6 4.6 0 0 1 4.6 4.6v.8z"/>', 20, stroke),
  menu: icon('<path d="M1.5 4h17M1.5 10h17M1.5 16h17"/>', 20, stroke),
  menuShort: icon('<path d="M3.5 7h13M3.5 13h13"/>', 20, stroke),
  bag: icon('<path d="M3 6.5h14v8.3a2.7 2.7 0 0 1-2.7 2.7H5.7A2.7 2.7 0 0 1 3 14.8zM6.8 6.5a3.2 3.2 0 0 1 6.4 0"/>', 20, stroke),
  satchel: icon('<path d="M2.5 3h15l-.9 12a2.4 2.4 0 0 1-2.4 2.2H5.8A2.4 2.4 0 0 1 3.4 15zM6.6 3v1.2a3.4 3.4 0 0 0 6.8 0V3"/>', 20, stroke),
  arrow: icon('<path d="M3 10h14M12.5 5.5 17 10l-4.5 4.5"/>', 18, stroke),
  share: icon('<path d="M3 12.5v3A1.5 1.5 0 0 0 4.500 17h11a1.5 1.5 0 0 0 1.500-1.500v-3M10 13V2.800M6.200 6.500 10 2.700l3.800 3.800"/>', 13, 1.8),
});
