// Types for the browser scripts, read only by tsconfig.client.json; no page loads this file.
interface BhTheme { mode: string; accent: string; icon: string }

interface Window {
  bhTheme: { get(): BhTheme; set(change: Partial<BhTheme>): void };
}
