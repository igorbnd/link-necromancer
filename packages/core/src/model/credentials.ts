/**
 * Credentials, kept in their own module and deliberately out of `NecroConfig`.
 *
 * Config is serialized into the JSON report; credentials must never be. Separating the types
 * means a report serializer physically cannot reach a key through its config object
 * (requirements 9.4, 10.2).
 */
export interface Credentials {
  /** Nebius Token Factory, for the classifier and verifier models. */
  readonly nebiusApiKey?: string;
  /** Tavily, for successor search and content extraction. */
  readonly tavilyApiKey?: string;
  /** GitHub, for PR creation and for dashboard repository reads. */
  readonly githubToken?: string;
}

/** The credential values present, for registering with the redactor at startup. */
export function credentialValues(credentials: Credentials): readonly (string | undefined)[] {
  return [credentials.nebiusApiKey, credentials.tavilyApiKey, credentials.githubToken];
}
