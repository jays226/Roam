import type { Metadata, Viewport } from 'next';
import { Caveat, Inter, Inter_Tight, Instrument_Sans } from 'next/font/google';
import './globals.css';
// Type system modeled on doorlist.app: Instrument Sans for body/UI, Inter for headings, Inter Tight for big numbers.
const body = Instrument_Sans({ subsets:['latin'], weight:['400','500','600','700'], variable:'--font-body', display:'swap' });
const heading = Inter({ subsets:['latin'], weight:['500','600','700','800'], variable:'--font-heading', display:'swap' });
// Handwritten accent for titles (".script").
const script = Caveat({ subsets:['latin'], weight:['600','700'], variable:'--font-script', display:'swap' });
const numeric = Inter_Tight({ subsets:['latin'], weight:['600','700','800'], variable:'--font-numeric', display:'swap' });
export const metadata: Metadata = { metadataBase:new URL(process.env.NEXT_PUBLIC_APP_URL||'http://localhost:3000'),title:'Roam — From group chat to getaway', description:'Get the whole crew from “I’m down” to locked in.', manifest:'/manifest.webmanifest' };
export const viewport: Viewport = {themeColor:'#16181C'};
export default function RootLayout({children}:{children:React.ReactNode}) { return <html lang="en" className={`${body.variable} ${heading.variable} ${numeric.variable} ${script.variable}`}><body>{children}</body></html>; }
