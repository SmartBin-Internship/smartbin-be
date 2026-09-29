import 'dotenv/config';
import AppDataSource from '../data-source';
import {
  CmsContent,
  CmsContentStatus,
  CmsContentType,
  CmsPublishPage,
} from '../modules/cms/entities/cms-content.entity';
import {
  CmsFaq,
  CmsFaqStatus,
  CmsFaqType,
} from '../modules/cms/entities/cms-faq.entity';
import {
  CmsProduct,
  CmsProductCapacity,
  CmsProductStatus,
} from '../modules/cms/entities/cms-product.entity';
import {
  contentTranslations,
  faqTranslations,
  productTranslations,
} from './seed-cms-translations';

/**
 * Seeds the CMS tables with the copy the public website (smartbin-fe) currently
 * ships as hardcoded mock data, all marked `published`. Idempotent: re-running
 * updates existing rows matched by a natural key.
 *
 * Each row also gets its Khmer/Chinese `translations` from
 * `seed-cms-translations.ts`, looked up by that same natural key. Run
 * `npm run migration:run` first — the `translations` column comes from
 * `AddTranslationsToCms1788580000000`.
 */

const products: Array<Partial<CmsProduct>> = [
  {
    name: 'SmartBin Pro',
    capacity: CmsProductCapacity.L50,
    tagline: 'AI-guided waste collection for modern cities',
    description:
      'An intelligent sensor-enabled bin that optimizes pickup routes, reduces overflow, and improves public cleanliness.',
    price: '$4,200',
    badge: 'Most Popular',
    releaseDate: new Date('2026-05-18'),
    images: [],
    features: [
      'Fill-level monitoring',
      'Solar-powered operation',
      'Remote diagnostics',
      'Mobile alert delivery',
    ],
    benefits: [
      'Reduce overflow incidents with predictive fill monitoring.',
      'Decrease collection frequency through smart route planning.',
      'Enable remote maintenance alerts to keep uptime high.',
    ],
    specifications: [
      {
        id: 'connectivity',
        label: 'Connectivity',
        value: '4G / LoRaWAN / NB-IoT',
      },
      { id: 'power', label: 'Power', value: 'Solar + battery backup' },
      { id: 'dimensions', label: 'Dimensions', value: '120 x 75 x 210 cm' },
      { id: 'weight', label: 'Weight', value: '145 kg' },
      { id: 'material', label: 'Material', value: 'Reinforced polymer shell' },
    ],
    applications: [
      'Smart city public waste collection',
      'University campus and facility management',
      'Park and recreational area waste monitoring',
    ],
    status: CmsProductStatus.PUBLISHED,
  },
  {
    name: 'Smart Route Suite',
    capacity: CmsProductCapacity.L20,
    tagline: 'Predictive analytics for collection planning',
    description:
      'Turn historical and real-time data into smarter routing decisions, helping teams reduce fuel cost and service delays.',
    price: '$2,800',
    badge: 'New',
    releaseDate: new Date('2026-06-04'),
    images: [],
    features: [
      'Route optimization',
      'Demand forecasting',
      'Performance dashboards',
      'API integrations',
    ],
    benefits: [
      'Optimize routes using demand forecasting.',
      'Lower fuel costs with better collection planning.',
      'Monitor performance from a single dashboard.',
    ],
    specifications: [
      { id: 'platform', label: 'Platform', value: 'SaaS cloud dashboard' },
      {
        id: 'integrations',
        label: 'Integrations',
        value: 'GIS, ERP, fleet telematics',
      },
      { id: 'users', label: 'Users', value: 'Unlimited seats' },
      { id: 'retention', label: 'Data retention', value: '24 months' },
    ],
    applications: [
      'Municipal fleet scheduling',
      'Private waste contractors',
      'Recycling and sustainability programs',
    ],
    status: CmsProductStatus.PUBLISHED,
  },
  {
    name: 'Pulse Collection',
    capacity: CmsProductCapacity.L10,
    tagline: 'Operational control for field teams',
    description:
      'A lightweight dashboard that gives supervisors transparent visibility into collection execution and service health.',
    price: '$1,950',
    badge: 'Reliable',
    releaseDate: new Date('2026-04-26'),
    images: [],
    features: [
      'Crew scheduling',
      'Live task updates',
      'Exception handling',
      'Audit trail',
    ],
    benefits: [
      'Improve field communication with mobile updates.',
      'Track exceptions and service quality faster.',
      'Create operational consistency across teams.',
    ],
    specifications: [
      { id: 'deployment', label: 'Deployment', value: 'Web + mobile app' },
      { id: 'offline', label: 'Offline mode', value: 'Yes' },
      { id: 'alerts', label: 'Alerts', value: 'SMS, email, push' },
      { id: 'security', label: 'Security', value: 'Role-based access' },
    ],
    applications: [
      'Daily route execution',
      'Service exception management',
      'Inspection and compliance workflows',
    ],
    status: CmsProductStatus.PUBLISHED,
  },
  {
    name: 'Sense Node',
    capacity: CmsProductCapacity.L5,
    tagline: 'Ultra-low power monitoring for any environment',
    description:
      'Compact environmental sensors that track bin status, temperature, and usage patterns without heavy infrastructure.',
    price: '$980',
    badge: 'Flexible',
    releaseDate: new Date('2026-03-14'),
    images: [],
    features: [
      'Battery efficient',
      'Weather resistant',
      'Easy deployment',
      'Secure transmission',
    ],
    benefits: [
      'Deploy sensors quickly across many sites.',
      'Gain continuous insights into bin health.',
      'Support safety and environmental reporting.',
    ],
    specifications: [
      { id: 'battery', label: 'Battery life', value: 'Up to 2 years' },
      { id: 'connectivity', label: 'Connectivity', value: 'LoRaWAN / NB-IoT' },
      { id: 'temp', label: 'Temperature range', value: '-20°C to 55°C' },
      { id: 'ip', label: 'Ingress protection', value: 'IP67' },
    ],
    applications: [
      'Remote waste sensor networks',
      'Environmental monitoring in public spaces',
      'Smart infrastructure deployments',
    ],
    status: CmsProductStatus.PUBLISHED,
  },
];

const faqs: Array<Partial<CmsFaq>> = [
  {
    order: 1,
    question: 'What is a Smart Bin?',
    answer:
      'A Smart Bin is a connected waste-management solution that helps teams monitor capacity, improve collection planning, and keep public spaces cleaner.',
    type: CmsFaqType.GENERAL,
    status: CmsFaqStatus.PUBLISHED,
  },
  {
    order: 2,
    question: 'Can Smart Bin work for my location?',
    answer:
      'Yes. We can help plan solutions for offices, schools, public spaces, commercial areas, and other locations. Send us a few details and our team will recommend the right setup.',
    type: CmsFaqType.PRODUCTS,
    status: CmsFaqStatus.PUBLISHED,
  },
  {
    order: 3,
    question: 'Do you provide installation and support?',
    answer:
      'Our team can support deployment, setup, and ongoing technical questions. Contact us with your project details so we can guide you through the next steps.',
    type: CmsFaqType.INSTALLATION,
    status: CmsFaqStatus.PUBLISHED,
  },
  {
    order: 4,
    question: 'How quickly will I receive a reply?',
    answer:
      'We aim to respond during business hours, Monday through Friday from 8:00 AM to 5:00 PM.',
    type: CmsFaqType.SUPPORT,
    status: CmsFaqStatus.PUBLISHED,
  },
  {
    order: 5,
    question: 'How does bin collection scheduling work?',
    answer:
      'Fill-level readings feed route planning so crews are dispatched when bins actually need service, cutting unnecessary trips.',
    type: CmsFaqType.COLLECTION,
    status: CmsFaqStatus.PUBLISHED,
  },
];

const contents: Array<Partial<CmsContent>> = [
  {
    type: CmsContentType.PAGE,
    title: 'Home hero',
    page: CmsPublishPage.HOME,
    section: 'hero',
    heading: 'Smarter waste management for cleaner cities',
    body: 'SmartBin connects sensors, live data, and collection teams so waste is handled before it becomes a problem.',
    status: CmsContentStatus.PUBLISHED,
  },
  {
    type: CmsContentType.PAGE,
    title: 'Home overview',
    page: CmsPublishPage.HOME,
    section: 'overview',
    heading: 'One platform for the whole collection workflow',
    body: 'Monitor fill levels, plan routes, and respond to alerts from a single connected system.',
    status: CmsContentStatus.PUBLISHED,
  },
  // The About page's four sections, matching the admin editor's schema
  // (`pageContentSchema.ts`) and what smartbin-fe's About page renders. As
  // with Contact, `fields` is what the site reads; `heading`/`body` are the
  // derived summary. Images are left unset so the site keeps its bundled
  // defaults until an admin picks one from the Media Library.
  {
    type: CmsContentType.PAGE,
    title: 'About — Hero',
    page: CmsPublishPage.ABOUT,
    section: 'hero',
    heading:
      'Building smarter and cleaner cities with connected waste intelligence',
    body: 'SmartBin brings sensors, live data, and actionable insights together so teams can monitor waste more effectively and respond faster.',
    fields: {
      eyebrow: 'About SmartBin',
      title:
        'Building smarter and cleaner cities with connected waste intelligence',
      body: 'SmartBin brings sensors, live data, and actionable insights together so teams can monitor waste more effectively and respond faster.',
    },
    status: CmsContentStatus.PUBLISHED,
  },
  {
    type: CmsContentType.PAGE,
    title: 'About — What is SmartBin + How it works',
    page: CmsPublishPage.ABOUT,
    section: 'whatIs',
    heading: 'Waste operations you can actually see',
    body: 'SmartBin combines connected sensors, communication networks, and a digital platform so operators know what is happening at every bin and can act with confidence — resulting in better planning and cleaner public spaces.',
    fields: {
      eyebrow: 'What is SmartBin?',
      title: 'Waste operations you can actually see',
      body: 'SmartBin combines connected sensors, communication networks, and a digital platform so operators know what is happening at every bin and can act with confidence — resulting in better planning and cleaner public spaces.',
      steps: JSON.stringify([
        {
          icon: 'Radio',
          title: 'Sense',
          description:
            'Sensors inside each bin measure fill level in real time.',
        },
        {
          icon: 'Wifi',
          title: 'Connect',
          description: 'Readings are sent securely to the SmartBin platform.',
        },
        {
          icon: 'BarChart3',
          title: 'Act',
          description:
            'Teams see which bins need service and plan collection before overflow.',
        },
      ]),
    },
    status: CmsContentStatus.PUBLISHED,
  },
  {
    type: CmsContentType.PAGE,
    title: 'About — Why it matters',
    page: CmsPublishPage.ABOUT,
    section: 'why',
    heading: 'Practical benefits for cities and teams',
    body: 'To contribute to cleaner, smarter, and more sustainable cities through connected waste management technology.',
    fields: {
      eyebrow: 'Why it matters',
      title: 'Practical benefits for cities and teams',
      vision:
        'To contribute to cleaner, smarter, and more sustainable cities through connected waste management technology.',
      mission:
        'To provide smart technology that helps organizations monitor waste more effectively, improve collection management, and make better use of data.',
      cards: JSON.stringify([
        {
          icon: 'Activity',
          title: 'Real-time monitoring',
          description: "Know every bin's fill level without a site visit.",
        },
        {
          icon: 'Truck',
          title: 'Smarter collection',
          description:
            "Service the bins that need it, skip the ones that don't.",
        },
        {
          icon: 'BarChart3',
          title: 'Data-driven decisions',
          description:
            'Use fill history to plan routes, capacity, and placement.',
        },
        {
          icon: 'Leaf',
          title: 'Cleaner cities',
          description: 'Prevent overflow and keep public spaces clean.',
        },
      ]),
    },
    status: CmsContentStatus.PUBLISHED,
  },
  {
    type: CmsContentType.PAGE,
    title: 'About — Call to Action',
    page: CmsPublishPage.ABOUT,
    section: 'cta',
    heading: 'See SmartBin in action',
    body: 'Check live bin status across the network, or talk to our team about bringing SmartBin to your city or organization.',
    fields: {
      title: 'See SmartBin in action',
      body: 'Check live bin status across the network, or talk to our team about bringing SmartBin to your city or organization.',
    },
    status: CmsContentStatus.PUBLISHED,
  },
  // The Contact page's three sections, matching the admin editor's schema
  // (`pageContentSchema.ts`) and what smartbin-fe's Contact page renders. The
  // `fields` map is what the site actually reads; `heading`/`body` are the
  // derived summary the content list shows.
  {
    type: CmsContentType.PAGE,
    title: 'Contact — Hero',
    page: CmsPublishPage.CONTACT,
    section: 'hero',
    heading: 'Get in Touch',
    body: "Have questions about Smart Bin solutions? We're here to help. Contact our team for product inquiries, support, or partnership opportunities.",
    fields: {
      eyebrow: 'Contact Us',
      title: 'Get in Touch',
      body: "Have questions about Smart Bin solutions? We're here to help. Contact our team for product inquiries, support, or partnership opportunities.",
    },
    status: CmsContentStatus.PUBLISHED,
  },
  {
    type: CmsContentType.PAGE,
    title: 'Contact — Contact Info Cards',
    page: CmsPublishPage.CONTACT,
    section: 'info',
    heading: 'Contact information',
    body: '',
    fields: {
      phone: '+855 12 345 678',
      location: 'Phnom Penh, Cambodia',
      hours: 'Mon-Fri: 8AM - 5PM',
    },
    status: CmsContentStatus.PUBLISHED,
  },
  {
    type: CmsContentType.PAGE,
    title: 'Contact — Why Contact Us',
    page: CmsPublishPage.CONTACT,
    section: 'details',
    heading: "Let's build something great together",
    body: '',
    fields: {
      eyebrow: 'Why Contact Us?',
      title: "Let's build something great together",
      body: '',
      cards: JSON.stringify([
        {
          icon: 'MessageSquare',
          title: 'Product Inquiries',
          description:
            'Learn more about our Smart Bin products and find the right solution for your needs.',
        },
        {
          icon: 'MapPin',
          title: 'Installation Support',
          description:
            'Get assistance with deployment, setup, and integration of Smart Bin systems.',
        },
        {
          icon: 'Clock',
          title: 'Technical Support',
          description:
            'Our team is ready to help with any technical questions or issues.',
        },
      ]),
    },
    status: CmsContentStatus.PUBLISHED,
  },
  {
    type: CmsContentType.PAGE,
    title: 'Live map header',
    page: CmsPublishPage.LIVEMAP,
    section: 'header',
    heading: 'Live status for all connected bins',
    body: 'Tap a marker, list card, or filter to focus on a bin.',
    status: CmsContentStatus.PUBLISHED,
  },
];

async function seed() {
  console.log('Starting CMS seed...');
  await AppDataSource.initialize();
  console.log('Database connected.');

  const productRepo = AppDataSource.getRepository(CmsProduct);
  const faqRepo = AppDataSource.getRepository(CmsFaq);
  const contentRepo = AppDataSource.getRepository(CmsContent);

  for (const english of products) {
    const data = {
      ...english,
      translations: productTranslations[english.name!] ?? {},
    };
    const existing = await productRepo.findOne({
      where: { name: data.name },
    });
    if (existing) {
      Object.assign(existing, data);
      await productRepo.save(existing);
      console.log(`🔄 Updated product: ${data.name}`);
    } else {
      await productRepo.save(productRepo.create(data));
      console.log(`🆕 Created product: ${data.name}`);
    }
  }

  for (const english of faqs) {
    const data = {
      ...english,
      translations: faqTranslations[english.question!] ?? {},
    };
    const existing = await faqRepo.findOne({
      where: { question: data.question },
    });
    if (existing) {
      Object.assign(existing, data);
      await faqRepo.save(existing);
      console.log(`🔄 Updated FAQ: ${data.question}`);
    } else {
      await faqRepo.save(faqRepo.create(data));
      console.log(`🆕 Created FAQ: ${data.question}`);
    }
  }

  for (const english of contents) {
    const data = {
      ...english,
      translations:
        contentTranslations[`${english.page}/${english.section}`] ?? {},
    };
    const existing = await contentRepo.findOne({
      where: { page: data.page, section: data.section },
    });
    if (existing) {
      Object.assign(existing, data);
      await contentRepo.save(existing);
      console.log(`🔄 Updated content: ${data.page}/${data.section}`);
    } else {
      await contentRepo.save(contentRepo.create(data));
      console.log(`🆕 Created content: ${data.page}/${data.section}`);
    }
  }

  await AppDataSource.destroy();
  console.log('CMS seed complete.');
}

seed().catch((error) => {
  console.error('CMS seed failed:', error);
  process.exit(1);
});
