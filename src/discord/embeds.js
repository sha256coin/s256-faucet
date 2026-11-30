const { EmbedBuilder } = require('discord.js');
const config = require('../config');
const rpc = require('../rpc');
const logger = require('../utils/logger');

/**
 * @param {{ includeBalance?: boolean }} options - includeBalance defaults to
 *   false and does one extra RPC round-trip when true. Callers that render
 *   this embed fresh each time (e.g. /faucet-help) should pass true; be cautious
 *   opting in anywhere the result might sit around unrefreshed (e.g. pinned
 *   in a channel) since the balance will go stale as soon as the faucet
 *   pays out again.
 */
async function buildFaucetInfoEmbed({ includeBalance = false } = {}) {
  const embed = new EmbedBuilder()
    .setTitle('S256 Faucet')
    .setDescription('Get free S256 to try things out.')
    .addFields(
      {
        name: 'How to claim',
        value:
          'Type `/faucet` and enter your S256 address when Discord prompts for it - just the ' +
          'address itself, e.g. `s21qxyz...` (no extra symbols needed).',
      },
      {
        name: 'Limit',
        value: `Once per Discord account **and** once per address every **${config.faucet.cooldownHours}h**`,
      },
      { name: 'Confirmation', value: 'A block comes about every 20 minutes, so give your claim some time to confirm.' }
    )
    .setColor(0xf7931a);

  if (includeBalance) {
    let balanceLine = 'Unavailable right now';
    try {
      const balance = await rpc.getBalance();
      balanceLine = `${balance} S256`;
    } catch (err) {
      logger.warn('Failed to fetch faucet balance for embed:', err.message);
    }
    embed.addFields({ name: 'Faucet balance', value: balanceLine, inline: true });
  }

  if (config.faucet.topupAddress) {
    embed.addFields({
      name: 'Help refill the faucet',
      value: `\`${config.faucet.topupAddress}\``,
    });
  }

  if (config.devFundAddress) {
    embed.addFields({
      name: 'Support development',
      value: `\`${config.devFundAddress}\``,
    });
  }

  return embed;
}

module.exports = { buildFaucetInfoEmbed };
