import { redirect } from 'next/navigation';

/**
 * The root has no surface of its own. The server cannot read the session, so
 * everyone goes to the board, and its `RequireRole` sends a role it does not
 * admit to that role's own home.
 */
export default function Home() {
  redirect('/dispatch');
}
