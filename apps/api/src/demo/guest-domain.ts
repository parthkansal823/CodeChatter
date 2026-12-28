/** Every guest's email ends with this, which is how cleanup finds them (and the email digest skips them). */
export const GUEST_DOMAIN = "guest.codechatter.local";
export const isGuest = (email: string | null | undefined): boolean => email?.endsWith(`@${GUEST_DOMAIN}`) ?? false;
