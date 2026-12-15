// Prints the third-party licenses (licenses.ts), for the release image (Dockerfile) and the npm package.
import { thirdPartyLicenses } from "./licenses.ts";

process.stdout.write(thirdPartyLicenses(process.cwd()));
