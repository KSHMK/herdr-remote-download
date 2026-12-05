// Windows can expose Path instead of PATH. Replace the inherited key when isolating tool lookup.
export const pathKey = Object.keys(process.env).find(key => key.toUpperCase() === "PATH") ?? "PATH";
