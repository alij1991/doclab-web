// What a copy of the site needs from the web server that hands it out, written
// for three of them from the rules doc-lab.net itself is served with
// (public/_headers), so a change there reaches every copy. pack.mjs puts the
// files in the release archive, and self-host-check.mjs runs the real servers
// with them.
import { TYPES, headerRules, headersFor } from './built-site.mjs';

/**
 * The rules for a copy: those for every path of doc-lab.net, without one.
 * Strict-Transport-Security tells browsers to use nothing but HTTPS at a host
 * name for a year, on every port. At doc-lab.net that is right; on somebody's
 * own server it would lock visitors out of whatever else runs there without
 * HTTPS, so it is up to them. The rule that lets browsers keep hashed files
 * for a year is left out too: on a copy, asking again costs next to nothing.
 */
export function copyRules(text) {
  const every = headerRules(text).find((r) => r.pattern === '/*');
  return [{ ...every, lines: every.lines.filter((l) => l.name !== 'strict-transport-security') }];
}

/** The headers of a copy, as [name, value], with the names as people write them. */
function headers(text) {
  return Object.entries(headersFor('/', copyRules(text))).map(([name, value]) => {
    // Every one of these means something in one of the files below.
    if (/["$\\{}\n]/.test(value)) throw new Error(`public/_headers: ${name} has a character that would need care in a server's settings`);
    return [name.replace(/(^|-)[a-z]/g, (c) => c.toUpperCase()), value];
  });
}

const from = 'Written from https://github.com/alij1991/doclab-web/blob/main/public/_headers by scripts/server-settings.mjs.';

/** Static Web Server, which is in the container image. */
const staticWebServer = (text) => `# Settings of the web server in DocLab's container image (https://static-web-server.net).
# ${from}
[general]
# The headers below say how long browsers may keep a file.
cache-control-headers = false
# The only hidden file is .well-known/security.txt.
ignore-hidden-files = false

[[advanced.headers]]
source = "**"
[advanced.headers.headers]
${headers(text).map(([name, value]) => `${name} = "${value}"`).join('\n')}
`;

const nginx = (text) => `# DocLab's web tools on nginx, 1.18 or later.
# ${from}
#
# Copy this file to /etc/nginx/conf.d/doclab.conf and the site folder to
# /var/www/doclab/site, then change server_name to your address. With HTTPS the
# tools also work offline and can be installed: add your certificate here, or
# keep this behind a proxy that has one.
server {
    listen 80;
    server_name pdf.example.com;
    root /var/www/doclab/site;
    index index.html;
    error_page 404 /404.html;
    absolute_redirect off;

    # Older versions of nginx don't know all of these, and a browser runs no script with the wrong type.
    types {
${Object.entries(TYPES).map(([ext, type]) => `        ${type.split(';')[0].padEnd(26)}${ext.slice(1)};`).join('\n')}
    }
    default_type application/octet-stream;
    charset utf-8;
    gzip on;
    gzip_vary on;
    gzip_types text/css text/javascript application/json application/manifest+json application/wasm application/xml font/ttf font/otf image/svg+xml;

${headers(text).map(([name, value]) => `    add_header ${name} "${value}" always;`).join('\n')}
}
`;

const caddy = (text) => `# DocLab's web tools on Caddy 2.
# ${from}
#
# Copy the site folder to /srv/doclab/site and change the address below to your
# own. Caddy gets the certificate for HTTPS itself.
pdf.example.com {
	root * /srv/doclab/site
	encode zstd gzip
	header {
${headers(text).map(([name, value]) => `\t\t${name} "${value}"`).join('\n')}
	}
	file_server
	handle_errors {
		rewrite * /404.html
		file_server
	}
}
`;

/** The settings files, by name, for the text of public/_headers. */
export const serverSettings = (text) => ({ 'sws.toml': staticWebServer(text), 'nginx.conf': nginx(text), Caddyfile: caddy(text) });
