export interface CityLocationEntry {
  name: string;
  suburbs: string[];
}

export interface ProvinceLocationEntry {
  name: string;
  cities: CityLocationEntry[];
}

export interface CountryLocationEntry {
  code: string;
  name: string;
  dialCode: string;
  provinces: ProvinceLocationEntry[];
}

export const LOCATION_DATABASE: CountryLocationEntry[] = [
  {
    code: 'ZW',
    name: 'Zimbabwe',
    dialCode: '+263',
    provinces: [
      {
        name: 'Harare',
        cities: [
          {
            name: 'Harare',
            suburbs: [
              'Harare CBD',
              'Avondale',
              'Avondale West',
              'Avenues',
              'Belvedere',
              'Borrowdale',
              'Borrowdale Brooke',
              'Budiriro',
              'Chisipite',
              'Dzivarasekwa',
              'Eastlea',
              'Emerald Hill',
              'Glen Lorne',
              'Glen Norah',
              'Glen View',
              'Greendale',
              'Greystone Park',
              'Hatcliffe',
              'Hatfield',
              'Highfield',
              'Highlands',
              'Houghton Park',
              'Kambuzuma',
              'Kuwadzana',
              'Mabelreign',
              'Mabvuku',
              'Mandara',
              'Marlborough',
              'Mbare',
              'Milton Park',
              'Mount Pleasant',
              'Msasa',
              'Mufakose',
              'Newlands',
              'Pomona',
              'Prospect',
              'Rugare',
              'Southerton',
              'Sunridge',
              'Sunningdale',
              'Tafara',
              'Tynwald',
              'Vainona',
              'Warren Park',
              'Waterfalls',
              'Westgate',
              'Willowvale',
            ],
          },
          {
            name: 'Chitungwiza',
            suburbs: [
              'Seke Unit A',
              'Seke Unit B',
              'Seke Unit C',
              'Seke Unit D',
              'Seke Unit F',
              'Seke Unit G',
              'Seke Unit H',
              'Seke Unit J',
              'Seke Unit K',
              'Seke Unit L',
              'Seke Unit M',
              'Seke Unit N',
              'Seke Unit O',
              'Seke Unit P',
              'Zengeza 1',
              'Zengeza 2',
              'Zengeza 3',
              'Zengeza 4',
              'Zengeza 5',
              'St Marys',
              'Manyame Park',
            ],
          },
          {
            name: 'Epworth',
            suburbs: ['Epworth Central', 'Domboramwari', 'Overspill', 'Stopover', 'Solani', 'Chiremba'],
          },
          {
            name: 'Ruwa',
            suburbs: ['Ruwa Town', 'Damofalls', 'Springvale', 'Zimre Park', 'Windsor Park', 'Mabvazuva'],
          },
        ],
      },
      {
        name: 'Bulawayo',
        cities: [
          {
            name: 'Bulawayo',
            suburbs: [
              'Bulawayo CBD',
              'Ascot',
              'Barbourfields',
              'Bellevue',
              'Bradfield',
              'Burnside',
              'Cowdray Park',
              'Donnington',
              'Emakhandeni',
              'Entumbane',
              'Famona',
              'Hillcrest',
              'Hillside',
              'Ilanda',
              'Khumalo',
              'Lobengula',
              'Luveve',
              'Magwegwe',
              'Makokoba',
              'Malindela',
              'Matsheumhlope',
              'Morningside',
              'Mpopoma',
              'Nketa',
              'Nkulumane',
              'Northend',
              'Paddonhurst',
              'Pelandaba',
              'Pumula',
              'Riverside',
              'Selborne Park',
              'Suburbs',
              'Sunninghill',
              'Tshabalala',
              'Waterford',
            ],
          },
        ],
      },
      {
        name: 'Manicaland',
        cities: [
          {
            name: 'Mutare',
            suburbs: [
              'Mutare CBD',
              'Bordervale',
              'Chikanga',
              'Dangamvura',
              'Darlington',
              'Dreamhouse',
              'Fairbridge Park',
              'Fern Valley',
              'Florida',
              'Greenside',
              'Hobhouse',
              'Morningside',
              'Murambi',
              'Natview',
              'Palmerston',
              'Sakubva',
              'Tiger Kloof',
              'Utopia',
              'Weirmouth',
              'Yeovil',
              'Zimta Park',
            ],
          },
          {
            name: 'Rusape',
            suburbs: ['Rusape Town', 'Vengere', 'Mabvazuva', 'Tsanzaguru', 'Silverbow'],
          },
          {
            name: 'Chipinge',
            suburbs: ['Chipinge Town', 'Gaza', 'Medium Density', 'Low Density'],
          },
          {
            name: 'Nyanga',
            suburbs: ['Nyanga Village', 'Nyamhuka', 'Troutbeck', 'Juliasdale'],
          },
          {
            name: 'Chimanimani',
            suburbs: ['Chimanimani Village', 'Ngangu'],
          },
        ],
      },
      {
        name: 'Midlands',
        cities: [
          {
            name: 'Gweru',
            suburbs: [
              'Gweru CBD',
              'Ascot',
              'Athlone',
              'Daylesford',
              'Gweru East',
              'Harben Park',
              'Ivene',
              'Kopje',
              'Lundi Park',
              'Mkoba 1–10',
              'Mkoba 11–21',
              'Mambo',
              'Nashville',
              'Northlea',
              'Ridgemont',
              'Riverside',
              'Senga',
              'Southdowns',
              'Windsor Park',
            ],
          },
          {
            name: 'Kwekwe',
            suburbs: [
              'Kwekwe CBD',
              'Amaveni',
              'Chicago',
              'Fitchlea',
              'Globe & Phoenix',
              'Golden Mile',
              'Mbizo',
              'Msasa Park',
              'Newtown',
              'Redcliff',
              'Rutendo',
              'Torwood',
            ],
          },
          {
            name: 'Zvishavane',
            suburbs: ['Zvishavane Town', 'Eastlea', 'Highlands', 'Kandodo', 'Makwasha', 'Mandava', 'Mtonjeni'],
          },
          {
            name: 'Shurugwi',
            suburbs: ['Shurugwi Town', 'Makusha', 'Sebanga Park'],
          },
          {
            name: 'Gokwe',
            suburbs: ['Gokwe Centre', 'Mapfungautsi', 'Njelele', 'Sesame'],
          },
        ],
      },
      {
        name: 'Masvingo',
        cities: [
          {
            name: 'Masvingo',
            suburbs: [
              'Masvingo CBD',
              'Clipsham',
              'Eastvale',
              'Mucheke',
              'Rhodene',
              'Runyararo',
              'Rujeko',
              'Target Kopje',
              'Victoria Range',
              'Zimre Park',
            ],
          },
          {
            name: 'Chiredzi',
            suburbs: ['Chiredzi Town', 'Makondo', 'Tshovani', 'Low Density'],
          },
          {
            name: 'Triangle',
            suburbs: ['Triangle Town', 'Mufakose', 'Runyararo'],
          },
          {
            name: 'Gutu',
            suburbs: ['Mupandawana', 'Gutu Mission'],
          },
        ],
      },
      {
        name: 'Mashonaland West',
        cities: [
          {
            name: 'Chinhoyi',
            suburbs: ['Chinhoyi CBD', 'Brundish', 'Chikonohono', 'Cold Stream', 'Gadzema', 'Gunhill', 'Mapako', 'Mzari', 'Orange Grove', 'Ruvimbo'],
          },
          {
            name: 'Kadoma',
            suburbs: ['Kadoma CBD', 'Eiffel Flats', 'Ingezi', 'Mornington', 'Ngezi', 'Rimuka', 'Waverley', 'Westview'],
          },
          {
            name: 'Norton',
            suburbs: ['Norton Town', 'Katanga', 'Knowe', 'Maridale', 'Ngoni', 'Twin Lakes'],
          },
          {
            name: 'Kariba',
            suburbs: ['Kariba Heights', 'Mahombekombe', 'Nyamhunga', 'Batanai'],
          },
          {
            name: 'Chegutu',
            suburbs: ['Chegutu Town', 'Kaguvi', 'Pfupajena', 'Rufaro', 'Hintonville'],
          },
          {
            name: 'Karoi',
            suburbs: ['Karoi Town', 'Chiedza', 'Chikangwe', 'Claudia'],
          },
        ],
      },
      {
        name: 'Mashonaland East',
        cities: [
          {
            name: 'Marondera',
            suburbs: ['Marondera CBD', 'Cherutombo', 'Dombotombo', 'Lendy Park', 'Nyameni', 'Paradise Park', 'Rujeko', 'Ruzawi', 'Winston Park'],
          },
          {
            name: 'Murehwa',
            suburbs: ['Murehwa Centre', 'Nyamapanda'],
          },
          {
            name: 'Mutoko',
            suburbs: ['Mutoko Centre', 'Chindenga'],
          },
          {
            name: 'Chivhu',
            suburbs: ['Chivhu Town', 'Chakandinakira'],
          },
        ],
      },
      {
        name: 'Mashonaland Central',
        cities: [
          {
            name: 'Bindura',
            suburbs: ['Bindura CBD', 'Aerodrome', 'Chiwaridzo', 'Chipadze', 'Claverhill', 'Greenhill', 'Shashi View', 'Trojan'],
          },
          {
            name: 'Shamva',
            suburbs: ['Shamva Centre', 'Wadzanayi'],
          },
          {
            name: 'Mazowe',
            suburbs: ['Mazowe Centre', 'Concession', 'Glendale'],
          },
          {
            name: 'Mount Darwin',
            suburbs: ['Mount Darwin Centre', 'Pfura'],
          },
        ],
      },
      {
        name: 'Matabeleland North',
        cities: [
          {
            name: 'Victoria Falls',
            suburbs: ['Victoria Falls CBD', 'Chinotimba', 'Mkhosana', 'Aerodrome', 'Low Density'],
          },
          {
            name: 'Hwange',
            suburbs: ['Hwange Town', 'Baobab Hill', 'Empumalanga', 'Lwendulu', 'Madumabisa'],
          },
          {
            name: 'Lupane',
            suburbs: ['Lupane Centre'],
          },
          {
            name: 'Binga',
            suburbs: ['Binga Centre'],
          },
        ],
      },
      {
        name: 'Matabeleland South',
        cities: [
          {
            name: 'Beitbridge',
            suburbs: ['Beitbridge CBD', 'Dulibadzimu', 'Medium Density', 'Baobab'],
          },
          {
            name: 'Gwanda',
            suburbs: ['Gwanda CBD', 'Jahunda', 'Phakama', 'Spitzkop', 'Senondo'],
          },
          {
            name: 'Plumtree',
            suburbs: ['Plumtree Town', 'Dingumuzi', 'Mathendele'],
          },
          {
            name: 'Esigodini',
            suburbs: ['Esigodini Centre', 'Habane'],
          },
        ],
      },
    ],
  },
  {
    code: 'ZA',
    name: 'South Africa',
    dialCode: '+27',
    provinces: [
      {
        name: 'Gauteng',
        cities: [
          { name: 'Johannesburg', suburbs: ['Sandton', 'Rosebank', 'Midrand', 'Randburg', 'Soweto', 'Fourways', 'CBD'] },
          { name: 'Pretoria', suburbs: ['Centurion', 'Hatfield', 'Menlyn', 'Sunnyside', 'Brooklyn'] },
        ],
      },
      {
        name: 'Western Cape',
        cities: [
          { name: 'Cape Town', suburbs: ['City Bowl', 'Sea Point', 'Claremont', 'Bellville', 'Century City'] },
        ],
      },
      {
        name: 'KwaZulu-Natal',
        cities: [
          { name: 'Durban', suburbs: ['Umhlanga', 'Berea', 'Morningside', 'Westville'] },
        ],
      },
    ],
  },
  {
    code: 'BW',
    name: 'Botswana',
    dialCode: '+267',
    provinces: [
      {
        name: 'South-East',
        cities: [
          { name: 'Gaborone', suburbs: ['CBD', 'Phakalane', 'Block 6', 'Block 8', 'Broadhurst', 'Mogoditshane'] },
        ],
      },
      {
        name: 'North-East',
        cities: [
          { name: 'Francistown', suburbs: ['CBD', 'Phase IV', 'Monarch', 'Satellite'] },
        ],
      },
    ],
  },
  {
    code: 'ZM',
    name: 'Zambia',
    dialCode: '+260',
    provinces: [
      {
        name: 'Lusaka',
        cities: [
          { name: 'Lusaka', suburbs: ['Kabulonga', 'Woodlands', 'Roma', 'Avondale', 'Rhodes Park'] },
        ],
      },
      {
        name: 'Copperbelt',
        cities: [
          { name: 'Ndola', suburbs: ['Kansenshi', 'Northrise', 'CBD'] },
          { name: 'Kitwe', suburbs: ['Riverside', 'Parklands', 'Nkana'] },
        ],
      },
    ],
  },
  {
    code: 'GB',
    name: 'United Kingdom',
    dialCode: '+44',
    provinces: [
      {
        name: 'England',
        cities: [
          { name: 'London', suburbs: ['Central London', 'Croydon', 'Stratford', 'Barking', 'Wembley'] },
          { name: 'Manchester', suburbs: ['City Centre', 'Salford', 'Didsbury', 'Trafford'] },
          { name: 'Birmingham', suburbs: ['City Centre', 'Edgbaston', 'Handsworth', 'Solihull'] },
          { name: 'Leeds', suburbs: ['City Centre', 'Headingley', 'Chapel Allerton'] },
        ],
      },
      {
        name: 'Scotland',
        cities: [{ name: 'Glasgow', suburbs: ['City Centre', 'West End'] }, { name: 'Edinburgh', suburbs: ['Central', 'Leith'] }],
      },
    ],
  },
  {
    code: 'US',
    name: 'United States',
    dialCode: '+1',
    provinces: [
      {
        name: 'Texas',
        cities: [{ name: 'Dallas', suburbs: ['Downtown', 'Irving', 'Plano'] }, { name: 'Houston', suburbs: ['Downtown', 'Katy', 'Sugar Land'] }],
      },
      {
        name: 'New York',
        cities: [{ name: 'New York City', suburbs: ['Manhattan', 'Brooklyn', 'Queens', 'Bronx'] }],
      },
      {
        name: 'California',
        cities: [{ name: 'Los Angeles', suburbs: ['Downtown', 'Santa Monica', 'Pasadena'] }],
      },
    ],
  },
  {
    code: 'CA',
    name: 'Canada',
    dialCode: '+1',
    provinces: [
      {
        name: 'Ontario',
        cities: [{ name: 'Toronto', suburbs: ['Downtown', 'North York', 'Scarborough', 'Mississauga'] }],
      },
      {
        name: 'Alberta',
        cities: [{ name: 'Calgary', suburbs: ['Downtown', 'NE Calgary', 'NW Calgary'] }],
      },
    ],
  },
  {
    code: 'AU',
    name: 'Australia',
    dialCode: '+61',
    provinces: [
      {
        name: 'New South Wales',
        cities: [{ name: 'Sydney', suburbs: ['CBD', 'Parramatta', 'Liverpool'] }],
      },
      {
        name: 'Victoria',
        cities: [{ name: 'Melbourne', suburbs: ['CBD', 'Dandenong', 'Clayton'] }],
      },
      {
        name: 'Western Australia',
        cities: [{ name: 'Perth', suburbs: ['CBD', 'Joondalup', 'Cannington'] }],
      },
    ],
  },
];

export const ALL_COUNTRIES = LOCATION_DATABASE.map((c) => c.name);

export function getProvincesForCountry(countryName: string): ProvinceLocationEntry[] {
  const found = LOCATION_DATABASE.find((c) => c.name.toLowerCase() === countryName.trim().toLowerCase());
  return found?.provinces ?? [];
}

export function getCitiesForProvince(countryName: string, provinceName?: string): CityLocationEntry[] {
  const provinces = getProvincesForCountry(countryName);
  if (!provinceName || provinceName === 'All') {
    return provinces.flatMap((p) => p.cities);
  }
  const prov = provinces.find((p) => p.name.toLowerCase() === provinceName.trim().toLowerCase());
  return prov?.cities ?? [];
}

export function getSuburbsForCity(countryName: string, cityName: string): string[] {
  const provinces = getProvincesForCountry(countryName);
  for (const prov of provinces) {
    const city = prov.cities.find((c) => c.name.toLowerCase() === cityName.trim().toLowerCase());
    if (city) return city.suburbs;
  }
  return [];
}

export function findProvinceByCity(countryName: string, cityName: string): string {
  const provinces = getProvincesForCountry(countryName);
  for (const prov of provinces) {
    if (prov.cities.some((c) => c.name.toLowerCase() === cityName.trim().toLowerCase())) {
      return prov.name;
    }
  }
  return provinces[0]?.name ?? '';
}

export function mapCountryCodeToName(code?: string | null): string | null {
  if (!code) return null;
  const upper = code.trim().toUpperCase();
  const matched = LOCATION_DATABASE.find((c) => c.code === upper);
  return matched?.name ?? null;
}

export const ALL_ZIMBABWE_CITIES = getCitiesForProvince('Zimbabwe').map((c) => c.name);
