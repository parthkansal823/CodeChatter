/*
 * Links in an AI's answer. A file it read may have told it to write one with the room's text in its address, so that following it would send that
 * text to whoever has the address. Such a link isn't one that can be followed, and every other says where it goes.
 */

/** More than this in one piece of an address isn't the name of a page. A commit's is 40. */
const LONGEST_PIECE = 60;
const LONGEST_QUERY = 100;

export type AnswerLink = { href: string; host: string } | { refused: string };

export function answerLink(href: string): AnswerLink {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return { refused: "It isn't a whole address." };
  }
  if (url.protocol === "mailto:") return url.search ? { refused: "It would fill in an email for you." } : { href, host: "email" };
  if (url.protocol !== "https:" && url.protocol !== "http:") return { refused: "It isn't the address of a page." };
  if (url.username || url.password) return { refused: "It has a name or a password in it." };
  const plain = (text: string) => {
    try {
      return decodeURIComponent(text);
    } catch {
      return text;
    }
  };
  // A page's own title can be long, in words with dashes between them. What's been packed to fit an address has none.
  const packed = (piece: string) => plain(piece).split(/[-_.~+ ]/).some((word) => word.length > LONGEST_PIECE);
  const long = plain(url.search).length > LONGEST_QUERY || url.pathname.split("/").some(packed) || packed(url.hash) || url.hash.length > 200 || url.pathname.length > 400 || url.hostname.length > 100 || url.hostname.split(".").some((part) => part.length > 40);
  return long ? { refused: "Its address is long enough to carry something from this room to that site." } : { href: url.href, host: url.host.replace(/^www\./, "") };
}
