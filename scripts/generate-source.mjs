import fs from "node:fs";

const readJson = (path, fallback = {}) => {
  if (!fs.existsSync(path)) return fallback;
  return JSON.parse(fs.readFileSync(path, "utf8"));
};

const packageJson = readJson("package.json");
const infoPlist = readJson("build/Info.plist.json");
const entitlements = readJson("build/Entitlements.json");
const repository = process.env.GITHUB_REPOSITORY ?? "Leboxis/kdrive-media-ios";
const owner = process.env.GITHUB_REPOSITORY_OWNER ?? repository.split("/")[0];
const version = packageJson.version;
const buildVersion = process.env.GITHUB_RUN_NUMBER ?? "1";
const shortSha = (process.env.GITHUB_SHA ?? "local").slice(0, 7);
const date = new Date().toISOString();
const downloadBase = `https://github.com/${repository}/releases/download/latest`;
const downloadURL = `${downloadBase}/kDrive.ipa`;
const iconURL = `https://raw.githubusercontent.com/${repository}/main/docs/icon.png`;
const website = `https://github.com/${repository}`;
const size = fs.statSync("kDrive.ipa").size;
const project = fs.existsSync("ios/App/App.xcodeproj/project.pbxproj")
  ? fs.readFileSync("ios/App/App.xcodeproj/project.pbxproj", "utf8")
  : "";
const minOSVersion = project.match(/IPHONEOS_DEPLOYMENT_TARGET = ([0-9.]+);/)?.[1] ?? "14.0";
const description = `Build ${buildVersion} (${shortSha}) généré automatiquement sur push main.`;
const versionEntry = {
  version,
  buildVersion,
  date,
  localizedDescription: description,
  downloadURL,
  size,
  minOSVersion,
};
const privacy = Object.fromEntries(
  Object.entries(infoPlist).filter(([key]) => key.endsWith("UsageDescription"))
);
const appPermissions = {
  entitlements: Object.keys(entitlements).filter(
    (key) => !["application-identifier", "com.apple.developer.team-identifier"].includes(key)
  ),
  privacy,
};
const app = {
  name: "kDrive",
  bundleIdentifier: "com.kdrive.media",
  developerName: owner,
  subtitle: "Vos médias kDrive sur iPhone.",
  localizedDescription: "Consultation, recherche, favoris, import de médias et création de dossiers dans kDrive.",
  iconURL,
  tintColor: "#60A5FA",
  category: "photo-video",
  appPermissions,
};
const liveApp = {
  beta: false,
  ...app,
  version,
  versionDate: date,
  versionDescription: description,
  downloadURL,
  size,
  versions: [versionEntry],
};
const liveSource = {
  name: "kDrive",
  identifier: "com.kdrive.media.source",
  website,
  subtitle: "Builds iOS automatiques de kDrive.",
  description: "IPA non signés générés à chaque push sur main. Signature requise avec AltStore ou LiveContainer lors de l’installation.",
  tintColor: "#60A5FA",
  iconURL,
  apps: [liveApp],
};
const altSource = {
  name: "kDrive",
  subtitle: "Builds iOS automatiques de kDrive.",
  description: "IPA non signés générés à chaque push sur main. Signature requise avec AltStore ou LiveContainer lors de l’installation.",
  website,
  tintColor: "#60A5FA",
  iconURL,
  featuredApps: ["com.kdrive.media"],
  apps: [{ ...app, versions: [versionEntry] }],
  news: [],
};

fs.mkdirSync("release", { recursive: true });
fs.writeFileSync("release/apps.json", `${JSON.stringify(liveSource, null, 2)}\n`);
fs.writeFileSync("release/altstore.json", `${JSON.stringify(altSource, null, 2)}\n`);
console.log(`Sources generated for ${version} (${buildVersion}), IPA size ${size} bytes, min iOS ${minOSVersion}`);
