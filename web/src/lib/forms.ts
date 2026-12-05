import { site } from "@/lib/site";

/** Shared between the forms (client) and the Server Functions that handle them. */
export type FormState = {
  status: "idle" | "success" | "error";
  message?: string;
  fieldErrors?: Record<string, string[] | undefined>;
  /** Submitted text values, returned on error so the form keeps what the visitor typed. */
  values?: Record<string, string>;
};

export const initialFormState: FormState = { status: "idle" };

/** CASL express-consent wording. Stored with each submission exactly as shown. */
export const CONSENT_TEXT = `Yes, email me market updates and new listings from ${site.agent.name}, ${site.brokerage.name}, Brokerage. I can unsubscribe at any time.`;

export const propertyTypes = ["Detached", "Semi-detached", "Townhouse", "Condo apartment", "Other"];

export const timelines = ["Within 3 months", "3 to 6 months", "6 to 12 months", "Just curious"];

export const contactTopics = [
  "Buying",
  "Selling",
  "Buying and selling",
  "Renting a home",
  "Leasing out my property",
  "Something else",
];

// ---------------------------------------------------------------------------
// Home evaluation / "What are you looking to do?" form. One list of questions drives the form, the
// server-side checks, the email to PK, the HubSpot note and the admin's lead list.

export type Intent = "sell" | "buy" | "lease-out" | "rent";

export const intents: { id: Intent; label: string; detail: string }[] = [
  { id: "sell", label: "Sell", detail: "my home" },
  { id: "buy", label: "Buy", detail: "a home" },
  { id: "lease-out", label: "Lease out", detail: "my property" },
  { id: "rent", label: "Rent", detail: "a home" },
];

export const intentLabel: Record<Intent, string> = {
  sell: "Sell their home",
  buy: "Buy a home",
  "lease-out": "Lease out their property",
  rent: "Rent a home",
};

/** Sell and lease out are about the visitor's own property (address needed); buy and rent are a search (area needed). */
export const ownsProperty = (intent: Intent) => intent === "sell" || intent === "lease-out";

export const otherArea = "Other (GTA)";
export const areas = [...site.serviceAreas, otherArea];

export type Question = {
  name: string;
  label: string;
  options: readonly string[];
  /** Tick boxes (any number) instead of a dropdown. */
  multiple?: boolean;
};

const homeTypes = ["Detached", "Semi-detached", "Townhouse", "Condo townhouse", "Condo apartment", "Bungalow", "Other"];
const bedrooms = ["Studio", "1", "2", "3", "4", "5+"];
const minBedrooms = ["Any", "1+", "2+", "3+", "4+", "5+"];
const bathrooms = ["1", "1.5", "2", "2.5", "3", "3.5", "4+"];
const monthlyRents = ["Under $2,000", "$2,000–$2,500", "$2,500–$3,000", "$3,000–$3,500", "$3,500–$4,500", "$4,500+"];

export const questions: Record<Intent, Question[]> = {
  sell: [
    { name: "propertyType", label: "Property type", options: homeTypes },
    { name: "bedrooms", label: "Bedrooms", options: bedrooms },
    { name: "bathrooms", label: "Bathrooms", options: bathrooms },
    {
      name: "size",
      label: "Size (sq ft)",
      options: ["Under 700", "700–1,100", "1,100–1,500", "1,500–2,000", "2,000–2,500", "2,500–3,000", "3,000+", "Not sure"],
    },
    { name: "parking", label: "Parking", options: ["None", "Driveway only", "Single garage", "Double garage", "Underground / assigned"] },
    {
      name: "basement",
      label: "Basement",
      options: ["No basement", "Unfinished", "Finished", "Finished, separate entrance", "Legal second unit"],
    },
    { name: "condition", label: "Condition", options: ["Move-in ready", "Needs minor updates", "Needs major work"] },
    { name: "timeline", label: "When might you sell?", options: ["Within 3 months", "3 to 6 months", "6 to 12 months", "Just curious"] },
    {
      name: "updates",
      label: "Updated in the last 10 years",
      options: ["Kitchen", "Bathrooms", "Roof", "Windows", "Flooring", "Furnace / AC", "Basement"],
      multiple: true,
    },
  ],
  "lease-out": [
    { name: "propertyType", label: "Property type", options: homeTypes },
    { name: "bedrooms", label: "Bedrooms", options: bedrooms },
    { name: "bathrooms", label: "Bathrooms", options: bathrooms },
    { name: "furnished", label: "Furnished?", options: ["Unfurnished", "Partly furnished", "Furnished"] },
    { name: "expectedRent", label: "Expected monthly rent", options: [...monthlyRents, "Not sure"] },
    { name: "available", label: "Available from", options: ["Now", "Within 1 month", "1 to 3 months", "3+ months"] },
    { name: "parking", label: "Parking", options: ["None", "1 spot", "2+ spots"] },
  ],
  buy: [
    { name: "propertyType", label: "Property type", options: ["Any", ...homeTypes] },
    {
      name: "budget",
      label: "Budget",
      options: ["Under $700K", "$700K–$900K", "$900K–$1.1M", "$1.1M–$1.4M", "$1.4M–$1.8M", "$1.8M+"],
    },
    { name: "minBedrooms", label: "Bedrooms", options: minBedrooms },
    { name: "timeline", label: "When do you want to move?", options: ["Within 3 months", "3 to 6 months", "6 to 12 months", "Just browsing"] },
    { name: "preApproved", label: "Mortgage pre-approved?", options: ["Yes", "In progress", "Not yet", "Paying cash"] },
    { name: "alsoSelling", label: "Do you need to sell first?", options: ["No", "Yes, I need to sell", "Not sure"] },
  ],
  rent: [
    { name: "propertyType", label: "Property type", options: ["Any", ...homeTypes, "Basement apartment"] },
    { name: "rentBudget", label: "Monthly budget", options: monthlyRents },
    { name: "minBedrooms", label: "Bedrooms", options: minBedrooms },
    { name: "moveIn", label: "Move-in", options: ["As soon as possible", "Within 1 month", "1 to 3 months", "3+ months"] },
    { name: "pets", label: "Pets?", options: ["No pets", "Cat", "Dog", "Other pets"] },
  ],
};

export const contactMethods = ["Phone call", "Text", "Email"];

export type Answer = { label: string; value: string };
