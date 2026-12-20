const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const config = require('../../config');
const apiClient = require('../apiClient');
const logger = require('../../utils/logger');

function formatDuration(ms) {
  const totalMinutes = Math.ceil(ms / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours <= 0) return `${minutes}m`;
  return `${hours}h ${minutes}m`;
}

const data = new SlashCommandBuilder()
  .setName('faucet')
  .setDescription('Request free S256 from the faucet')
  .addStringOption((option) =>
    option
      .setName('address')
      .setDescription('Your S256 wallet address, e.g. s21q... or S... (just the address, no < > symbols)')
      .setRequired(true)
  );

async function execute(interaction) {
  const rawInput = interaction.options.getString('address', true);
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  let result;
  try {
    result = await apiClient.requestClaim(interaction.user.id, rawInput);
  } catch (err) {
    logger.error('Faucet API call failed:', err);
    await interaction.editReply('The faucet is unreachable right now. Please try again in a few minutes.');
    return;
  }

  if (result.ok) {
    await interaction.editReply(
      `Sent **${result.amount} S256** to \`${result.address}\`.\nTx: \`${result.txid}\`\nBlocks come about every 20 minutes, so it can take a while to confirm.`
    );
    // Public activity announcement in the requesting channel - amount only,
    // no address/txid, so the claimant's wallet isn't tied to their Discord
    // account in public view.
    await interaction.channel
      ?.send(`🎉 <@${interaction.user.id}> claimed **${result.amount} S256** from the faucet!`)
      .catch((err) => logger.warn('Failed to post public claim announcement:', err.message));
    return;
  }

  switch (result.reason) {
    case 'rate_limited':
      await interaction.editReply(
        `You're going a bit fast - try again in ${Math.ceil(result.retryAfterMs / 1000)}s.`
      );
      break;
    case 'cooldown':
      await interaction.editReply(
        `${
          result.blockedBy === 'address'
            ? 'That address already received coins'
            : result.blockedBy === 'claimer'
              ? 'You already claimed (with another address)'
              : 'You (or that address) already claimed'
        } within the last ${config.faucet.cooldownHours}h. Try again in ${formatDuration(result.retryAfterMs)}.`
      );
      break;
    case 'placeholder_detected':
      await interaction.editReply(
        "That looks like the example text from the instructions, not a real address. " +
          "Replace `<your S256 address>` with your actual wallet address (no `<` or `>` needed) - " +
          'e.g. `/faucet address:s21qxyz...`'
      );
      break;
    case 'invalid_address':
      await interaction.editReply(
        "I couldn't find a valid S256 address in that. Make sure you're entering your real wallet " +
          'address, not example or placeholder text.'
      );
      break;
    case 'faucet_empty':
      await interaction.editReply(
        "The faucet is empty right now - it hasn't been topped up yet. Check back later!"
      );
      break;
    default:
      await interaction.editReply('Something went wrong sending your coins. Please try again shortly.');
  }
}

module.exports = { data, execute };
