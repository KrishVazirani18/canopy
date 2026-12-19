// What the user's computer is called in Canopy's words: "Mac" on a Mac, "computer" anywhere else ("Antigravity is not
// on this computer."). Windows users have a PC, but "computer" is the word Windows itself uses in its own messages.
export const machineWord = (platform = process.platform) => (platform === 'darwin' ? 'Mac' : 'computer');
