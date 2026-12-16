import axios from 'axios';

export const http = axios.create({
  timeout: 20_000,
  headers: { 'User-Agent': 'CoreframeBot/2.0 (+https://github.com/WhiskeySockets/Baileys)' },
});

/** An error whose message is safe to show to the user. */
export class UserError extends Error {
  constructor(message) {
    super(message);
    this.userMessage = message;
  }
}

export const fail = (message) => {
  throw new UserError(message);
};

/** Fetches JSON and turns network trouble into a friendly message. */
export async function getJson(url, options = {}) {
  try {
    const { data } = await http.get(url, options);
    return data;
  } catch (error) {
    if (error.response?.status === 404) fail('nothing was found for that.');
    fail('the online service did not answer. Try again in a moment.');
  }
}
