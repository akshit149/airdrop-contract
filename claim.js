const { ethers } = require("ethers");
const fs = require("fs");


// Configuration
const CONFIG = {
  WS_RPC_URL: "wss://socket-testnet.qubetics.work",
  CONTRACT_ADDRESS: "0x42074E242779D6f52687Ad4a73EE6bA9601e6080",
  PRIVATE_KEY:
    "",
  BATCH_SIZE: 50,
  DELAY_BETWEEN_BATCHES: 3000, // 3 seconds
  GAS_LIMIT: 400000,

  // Custom range - set these values or pass as command line arguments
  START_INDEX: 0,
  END_INDEX: 1000,
};

class AirdropClaimer {
  constructor(startIndex = null, endIndex = null) {
    this.startIndex = startIndex;
    this.endIndex = endIndex;
    this.provider = null;
    this.contract = null;
    this.totalClaimed = 0;
  }

  async initialize() {
    // Load ABI
    const abiData = JSON.parse(fs.readFileSync("./abi.json", "utf8"));

    // Setup provider and contract
    this.provider = new ethers.WebSocketProvider(CONFIG.WS_RPC_URL);
    const wallet = new ethers.Wallet(CONFIG.PRIVATE_KEY, this.provider);
    this.contract = new ethers.Contract(
      CONFIG.CONTRACT_ADDRESS,
      abiData,
      wallet
    );

    console.log(`💼 Claimer: ${wallet.address}`);

    // Check balances
    const walletBalance = await this.provider.getBalance(wallet.address);
    const contractBalance = await this.contract.getContractBalance();

    console.log(`💰 Wallet: ${ethers.formatEther(walletBalance)} ETH`);
    console.log(`🏪 Contract: ${ethers.formatEther(contractBalance)} ETH`);

    return contractBalance > 0;
  }

  async determineRange() {
    const totalAddresses = Number(
      await this.contract.getEligibleAddressCount()
    );

    // Use provided indices or default to full range
    const start = this.startIndex ?? 0;
    const end = this.endIndex ?? totalAddresses - 1;

    // Validate range
    if (start < 0 || end >= totalAddresses || start > end) {
      throw new Error(
        `Invalid range: ${start}-${end} (total: ${totalAddresses})`
      );
    }

    console.log(`📊 Total addresses: ${totalAddresses}`);
    console.log(
      `🎯 Processing range: ${start} to ${end} (${end - start + 1} addresses)`
    );

    return { start, end, total: totalAddresses };
  }

  async claimBatch(startIdx, endIdx) {
    try {
      console.log(`🔄 Claiming batch ${startIdx}-${endIdx}...`);

      // Check if batch has unclaimed tokens
      const [addresses, amounts] = await this.contract.getEligibleAddressRange(
        startIdx,
        endIdx
      );
      const unclaimedCount = amounts.filter((amount) => amount > 0).length;

      if (unclaimedCount === 0) {
        console.log(`⏭️  Batch ${startIdx}-${endIdx}: No unclaimed tokens`);
        return 0;
      }

      const totalAmount = amounts.reduce((sum, amount) => sum + amount, 0n);
      console.log(
        `📦 Batch ${startIdx}-${endIdx}: ${unclaimedCount} unclaimed (${ethers.formatEther(
          totalAmount
        )} ETH)`
      );

      // Execute claim transaction
      const gasEstimate = await this.contract.claimTokensByIndex.estimateGas(
        startIdx,
        endIdx
      );
      const tx = await this.contract.claimTokensByIndex(startIdx, endIdx, {
        gasLimit: Math.max((Number(gasEstimate) * 120) / 100, CONFIG.GAS_LIMIT),
      });

      console.log(`📝 TX: ${tx.hash}`);
      const receipt = await tx.wait();

      if (receipt.status === 1) {
        // Count successful claims from events
        const claimedEvents = receipt.logs.filter((log) => {
          try {
            const parsed = this.contract.interface.parseLog(log);
            return parsed?.name === "AirdropClaimed";
          } catch {
            return false;
          }
        });

        console.log(
          `✅ Batch ${startIdx}-${endIdx}: ${claimedEvents.length} claims successful (Gas: ${receipt.gasUsed})`
        );
        return claimedEvents.length;
      } else {
        console.log(`❌ Batch ${startIdx}-${endIdx}: Transaction failed`);
        return 0;
      }
    } catch (error) {
      console.error(`❌ Batch ${startIdx}-${endIdx}: ${error.message}`);
      return 0;
    }
  }

  async claimRange() {
    const { start, end } = await this.determineRange();

    console.log("\n🚀 Starting claim process...\n");

    // Process in batches
    for (let i = start; i <= end; i += CONFIG.BATCH_SIZE) {
      const batchEnd = Math.min(i + CONFIG.BATCH_SIZE - 1, end);
      const claimed = await this.claimBatch(i, batchEnd);
      this.totalClaimed += claimed;

      // Delay between batches (except last)
      if (batchEnd < end) {
        await new Promise((resolve) =>
          setTimeout(resolve, CONFIG.DELAY_BETWEEN_BATCHES)
        );
      }
    }

    console.log(`\n🎊 Process completed! Total claims: ${this.totalClaimed}`);
  }

  async cleanup() {
    if (this.provider?.websocket) {
      await this.provider.destroy();
    }
  }
}

async function main() {
  // Parse command line arguments or use config
  const args = process.argv.slice(2);
  const startIndex = args[0] ? parseInt(args[0]) : CONFIG.START_INDEX;
  const endIndex = args[1] ? parseInt(args[1]) : CONFIG.END_INDEX;

  const claimer = new AirdropClaimer(startIndex, endIndex);

  // Graceful shutdown
  process.on("SIGINT", async () => {
    console.log("\n⚠️  Shutting down...");
    await claimer.cleanup();
    process.exit(0);
  });

  try {
    if (!(await claimer.initialize())) {
      throw new Error("Contract has no balance or initialization failed");
    }

    await claimer.claimRange();
  } catch (error) {
    console.error("❌ Error:", error.message);
  } finally {
    await claimer.cleanup();
  }
}

if (require.main === module) {
  main().catch(console.error);
}
