export interface PiiResult {
  text: string;
  types: string[];
}

export function maskPii(input: string): PiiResult {
  let text = input;
  const types = new Set<string>();

  // 1. Emails
  const emailRegex = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
  if (emailRegex.test(text)) {
    types.add('email');
    text = text.replace(emailRegex, '[email hidden]');
  }

  // 2. Indian mobile numbers (+91 / 0 optional, spaces/dashes) and any 10+ digit run
  const phoneRegex = /(?:\+?91[\s-]?)?(?:0[\s-]?)?[6-9](?:[\s-]?\d){9}\b|\b\d{10,15}\b/g;
  if (phoneRegex.test(text)) {
    types.add('phone');
    text = text.replace(phoneRegex, '[phone hidden]');
  }

  // 3. Addresses: house/flat/plot numbers with street/road/nagar/colony/sector/lane/apartment/layout/cross/main, or 6-digit pincodes
  const addrKeywordRegex =
    /\b(?:house|h\.?\s*no\.?|flat|plot|apt|apartment|door)\s*(?:no\.?\s*)?#?[A-Za-z0-9/-]+(?:[^.!?\n]{0,60}?\b(?:road|rd|street|st|nagar|colony|sector|lane|apartment|apt|layout|cross|main|marg|vihar|enclave|phase|block)\b[^.!?\n]{0,40})?/gi;
  const streetLineRegex =
    /\b\d{1,5}[A-Za-z]?(?:[/-]\d+[A-Za-z]?)?,?\s+[A-Za-z0-9\s,.-]{2,45}\b(?:road|rd|street|st|nagar|colony|sector|lane|apartment|apt|layout|cross|main|marg|vihar|enclave)\b[^.!?\n]{0,30}/gi;
  const pincodeRegex = /\b[1-9]\d{5}\b/g;

  if (addrKeywordRegex.test(text)) {
    types.add('address');
    text = text.replace(addrKeywordRegex, '[address hidden]');
  }
  if (streetLineRegex.test(text)) {
    types.add('address');
    text = text.replace(streetLineRegex, '[address hidden]');
  }
  if (pincodeRegex.test(text)) {
    types.add('address');
    text = text.replace(pincodeRegex, '[address hidden]');
  }

  // 4. Names after "my name is", "I am", "this is"
  const nameRegex = /\b(my name is|i am|this is)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2})/gi;
  if (nameRegex.test(text)) {
    types.add('name');
    text = text.replace(nameRegex, (_m, prefix) => `${prefix} [name hidden]`);
  }

  return {
    text,
    types: Array.from(types),
  };
}
