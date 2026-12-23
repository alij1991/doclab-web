# DocLab web tools {version}

Free PDF tools for your own server: edit, merge, split, sign, compress, OCR and more. All the work happens in the
visitor's browser. Files are never uploaded, to your server or to any other.

This is the site at https://doc-lab.net as built from this commit:
https://github.com/alij1991/doclab-web/commit/{commit}

## With Docker

    docker run -d --name doclab -p 7330:8080 --restart unless-stopped ghcr.io/alij1991/doclab-web:latest

Then open http://localhost:7330, or the same port at your server's address. `docker compose up -d` in this folder does
the same, and takes away every right the container doesn't need.

To update a copy started with that command, run these two, and then the command again:

    docker pull ghcr.io/alij1991/doclab-web:latest
    docker rm -f doclab

With Compose, run `docker compose pull` and then `docker compose up -d`.

Every version also has a tag of its own, such as `:{version}`, for those who want to choose when to change. After going
back to an older one, browsers may hold on to the newer pages until you reload with Ctrl + F5.

To build the image yourself, run `docker build -t doclab-web .` here. If the container stops at once because the system
has no IPv6, add `-e SERVER_HOST=0.0.0.0`.

## With another web server

`site` is the whole site: files only, with no program and no database. `nginx.conf` has the settings for nginx 1.18 or
later, and `Caddyfile` those for Caddy 2. Any other web server will do if it

- serves the folder at an address or port of its own, such as https://pdf.example.com or http://192.168.1.20:7330, not
  inside a folder of another site
- sends the headers and the file types listed in `nginx.conf`
- answers with `404.html` when a page doesn't exist

Opening `index.html` straight from a disk doesn't work: browsers want these pages from a web server.

## HTTPS

Every tool works without it. Browsers want it for two extras: using the tools offline, in the browser or installed as an
app, and choosing where to save each file. On the computer that runs the copy, http://localhost has both as well. A proxy
with a certificate in front of the container is enough.

## Inside a page of your own

By default no other site may show the tools in a frame. To allow yours, replace `frame-ancestors 'none'` with
`frame-ancestors https://intranet.example.com` in the settings of your server. For the container those are in
`sws.toml`: `compose.yaml` has a line that makes it use yours. If your site uses HTTPS, the copy needs it too.

## Is this the real one?

GitHub signs what its computers build. With GitHub's command line (https://cli.github.com):

    gh attestation verify doclab-web.zip -R alij1991/doclab-web
    gh attestation verify oci://ghcr.io/alij1991/doclab-web:latest -R alij1991/doclab-web

With Git and Node.js 24 you can also build this version yourself, and compare every file with a running copy. The address
in the last line is the copy's:

    git clone https://github.com/alij1991/doclab-web
    cd doclab-web
    git checkout {commit}
    npm ci
    npm run build
    npm run compare-live http://localhost:7330

## Licence

MIT, see `LICENSE`. You may use the tools at work, change them, give them your own name and build them into a product,
also one that you sell. Keep the licence texts: `LICENSE`, and the page /licenses/ for the parts made by others. The
DocLab desktop app is a separate product and not included.

The server in the container is Static Web Server, https://static-web-server.net, under MIT or Apache-2.0.
