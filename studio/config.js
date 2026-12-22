// Where Studio publishes, and the limits it applies to uploaded files.
export const REPO = { owner: 'johndevrbx', name: 'johndevrbx.github.io', branch: 'main' };
// Public address used as commit author, so a private e-mail never lands in the history.
export const COMMIT_AUTHOR = { name: 'JohnDev', email: 'johndevrbx@users.noreply.github.com' };

export const LIMITS = {
  imageWidth: 2560,
  coverWidth: 1200,
  videoHeight: 1080,
  // Cloudflare Pages refuses files above 25 MiB and GitHub warns above 50 MB.
  fileBytes: 24 * 1024 * 1024,
};
