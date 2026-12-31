import { renderToStaticMarkup } from 'react-dom/server';
import charts from '../styles/charts.css?raw';
import layout from '../styles/report.css?raw';
import tokens from '../styles/tokens.css?raw';
import { Report } from './Report';
import type { ReportFacts } from './facts';

/** Nothing in the file may run or be loaded, whatever a column name or a value looks like. */
const POLICY = "default-src 'none'; style-src 'unsafe-inline'";

/** The report as one HTML file, with its styles and graphs inside. */
export const reportPage = (facts: ReportFacts): string =>
  `<!doctype html>\n${renderToStaticMarkup(
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="Content-Security-Policy" content={POLICY} />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{`${facts.project}: report`}</title>
        <style>{[tokens, charts, layout].join('\n')}</style>
      </head>
      <body>
        <Report {...facts} />
      </body>
    </html>,
  )}\n`;
