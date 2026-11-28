export const ORGANIC_FARM_CRATE_IMAGE =
  '/src/assets/images/organic_farm_crate_1794927768709.jpg';

const PRODUCE_IMAGE_BY_KEY: Array<{
  keywords: string[];
  batchSrc: string;
  storeSrc: string;
}> = [
  {
    keywords: ['carrot'],
    batchSrc: '/src/assets/images/organic_carrot_1794927770393.jpg',
    storeSrc: '/src/assets/images/store_carrot_1794928082096.jpg',
  },
  {
    keywords: ['tomato'],
    batchSrc: '/src/assets/images/organic_tomato_1794927770656.jpg',
    storeSrc: '/src/assets/images/store_tomato_1794928083340.jpg',
  },
  {
    keywords: ['spinach', 'palak'],
    batchSrc: '/src/assets/images/organic_spinach_1794927771176.jpg',
    storeSrc: '/src/assets/images/store_spinach_1794928083742.jpg',
  },
  {
    keywords: ['beetroot', 'beet'],
    batchSrc: '/src/assets/images/organic_beetroot_1794927772736.jpg',
    storeSrc: '/src/assets/images/store_beetroot_1794928084239.jpg',
  },
  {
    keywords: ['cucumber'],
    batchSrc: '/src/assets/images/organic_cucumber_1794927772539.jpg',
    storeSrc: '/src/assets/images/store_cucumber_1794928085657.jpg',
  },
  {
    keywords: ['beans', 'french bean'],
    batchSrc: '/src/assets/images/organic_green_beans_1794927772658.jpg',
    storeSrc: '/src/assets/images/store_green_beans_1794928084604.jpg',
  },
  {
    keywords: ['okra', 'bhindi', 'ladyfinger'],
    batchSrc: '/src/assets/images/organic_okra_1794927773795.jpg',
    storeSrc: '/src/assets/images/store_okra_1794928085428.jpg',
  },
  {
    keywords: ['capsicum', 'bell pepper'],
    batchSrc: '/src/assets/images/organic_capsicum_1794927773926.jpg',
    storeSrc: '/src/assets/images/store_capsicum_1794928085975.jpg',
  },
  {
    keywords: ['brinjal', 'eggplant', 'aubergine'],
    batchSrc: '/src/assets/images/organic_brinjal_1794927774187.jpg',
    storeSrc: '/src/assets/images/store_brinjal_1794928086196.jpg',
  },
  {
    keywords: ['coriander', 'cilantro', 'dhania'],
    batchSrc: '/src/assets/images/organic_coriander_1794927773609.jpg',
    storeSrc: '/src/assets/images/store_coriander_1794928086290.jpg',
  },
  {
    keywords: ['bottle gourd', 'gourd', 'lauki'],
    batchSrc: '/src/assets/images/organic_bottle_gourd_1794927774172.jpg',
    storeSrc: '/src/assets/images/store_bottle_gourd_1794928086545.jpg',
  },
  {
    keywords: ['green peas', 'peas', 'matar'],
    batchSrc: '/src/assets/images/organic_green_peas_1794927775779.jpg',
    storeSrc: '/src/assets/images/store_green_peas_1794928087846.jpg',
  },
];

export function getOrganicProduceImage(produceName: string): string {
  const lower = produceName.trim().toLowerCase();
  for (const entry of PRODUCE_IMAGE_BY_KEY) {
    if (entry.keywords.some((kw) => lower.includes(kw))) {
      return entry.batchSrc;
    }
  }
  return ORGANIC_FARM_CRATE_IMAGE;
}

export function getStoreLookProduceImage(produceName: string): string {
  const lower = produceName.trim().toLowerCase();
  for (const entry of PRODUCE_IMAGE_BY_KEY) {
    if (entry.keywords.some((kw) => lower.includes(kw))) {
      return entry.storeSrc;
    }
  }
  return ORGANIC_FARM_CRATE_IMAGE;
}
