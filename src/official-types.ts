export type Office = 'mayor' | 'council';
export type DistrictCategory = 'geographic' | 'plains-indigenous' | 'mountain-indigenous';

export type OfficialDistrict = {
  id: string;
  date: string;
  office: Office;
  countyCode: string;
  county: string;
  number: number | null;
  category: DistrictCategory;
  scope: string;
  seats: number;
  source: string;
  candidates: Record<string, string>;
};

export type OfficialPopulation = {
  schemaVersion: 1;
  sources: {
    archive: { url: string; sha256: string; catalogUrl: string; catalogDate: string };
    announcement: { url: string; sha256: string; reference: string };
    chiayiMayor: { url: string; reference: string };
  };
  counts: {
    counties: number;
    mayor: number;
    council: Record<DistrictCategory, number>;
    councilSeats: number;
    candidates: number;
  };
  districts: OfficialDistrict[];
};
