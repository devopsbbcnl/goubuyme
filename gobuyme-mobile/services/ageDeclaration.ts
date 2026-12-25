import { Alert } from 'react-native';

/** Code the backend returns when a new account would be created without the age declaration (NDPA). */
export const AGE_CONFIRMATION_CODE = 'AGE_CONFIRMATION_REQUIRED';

/** Shown on the sign-in screen when a first-time Google / Apple user closes the sheet without confirming. */
export const AGE_DECLINED_MESSAGE =
  'To create an account, please confirm you are 18 or older and accept the Terms of Service and Privacy Policy.';

/** True when an API error is the backend asking for the age declaration. */
export function needsAgeDeclaration(err: unknown): boolean {
  const e = err as { response?: { data?: { errors?: { code?: string }[] } } };
  return !!e.response?.data?.errors?.some((x) => x?.code === AGE_CONFIRMATION_CODE);
}

// The in-app sheet (components/AgeConsentSheet.tsx, mounted in the root layout) registers itself here.
type SheetOpener = () => Promise<boolean>;
let openSheet: SheetOpener | null = null;

/** Called by AgeConsentSheet on mount; returns the unregister function. */
export function registerAgeConsentSheet(opener: SheetOpener): () => void {
  openSheet = opener;
  return () => {
    if (openSheet === opener) openSheet = null;
  };
}

/**
 * Ask a first-time Google / Apple user to declare they are 18 or older and accept the terms.
 * Resolves true only if they tick both boxes and tap "Create account".
 */
export function askAgeAndTerms(): Promise<boolean> {
  if (openSheet) return openSheet();
  // Fallback if the sheet is not mounted for some reason: the old system alert.
  return new Promise((resolve) => {
    Alert.alert(
      'Create your account',
      'To continue, please confirm that you are 18 years of age or older and that you agree to the GoBuyMe Terms of Service and Privacy Policy.',
      [
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
        { text: 'I confirm', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

/** Fields to merge into the sign-in request once the person has confirmed. */
export const AGE_AND_TERMS_FIELDS = { confirmedAdult: true, acceptedTerms: true } as const;
