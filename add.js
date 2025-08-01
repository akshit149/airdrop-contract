const { ethers } = require("ethers");
const fs = require("fs");
const csv = require("csv-parser");

// Configuration
const WEBSOCKET_PROVIDER_URL = "wss://socket-testnet.qubetics.work"; // Replace with your WebSocket URL
const CONTRACT_ADDRESS = "0x42074E242779D6f52687Ad4a73EE6bA9601e6080"; // Replace with your contract address
const PRIVATE_KEY =
  "d615610ab9435f7be2c82e87d6f62c06c75aeb63a2ba6a5cb55260a38ae4cfa4"; // Replace with your private key
const CSV_FILE_PATH = "./addresses.csv"; // Path to your CSV file

// Contract function signatures
const ADD_BENEFICIARIES_SIG = "addBeneficiaries(address[],uint256[])";
const GET_COUNT_SIG = "getEligibleAddressCount()";

// Batch size for processing (to avoid gas limit issues)
const BATCH_SIZE = 100;

async function addBeneficiariesFromCSV() {
  try {
    console.log("🚀 Starting beneficiaries addition process...");

    // Setup provider and wallet
    const provider = new ethers.WebSocketProvider(WEBSOCKET_PROVIDER_URL);
    const wallet = new ethers.Wallet(PRIVATE_KEY, provider);

    console.log("📡 Connected to blockchain");
    console.log("👤 Wallet address:", wallet.address);

    // Read and parse CSV file
    const beneficiaries = await readCSVFile(CSV_FILE_PATH);
    console.log(`📄 Loaded ${beneficiaries.length} beneficiaries from CSV`);

    // Validate data
    validateBeneficiaries(beneficiaries);

    // Process in batches
    const batches = createBatches(beneficiaries, BATCH_SIZE);
    console.log(
      `📦 Processing ${batches.length} batches of ${BATCH_SIZE} addresses each`
    );

    for (let i = 0; i < batches.length; i++) {
      const batch = batches[i];
      const addresses = batch.map((b) => b.address);
      const amounts = batch.map((b) => ethers.parseEther(b.amount.toString()));

      console.log(
        `\n🔄 Processing batch ${i + 1}/${batches.length} (${
          batch.length
        } addresses)...`
      );

      try {
        // Prepare transaction data
        const iface = new ethers.Interface([
          `function ${ADD_BENEFICIARIES_SIG}`,
        ]);
        const data = iface.encodeFunctionData("addBeneficiaries", [
          addresses,
          amounts,
        ]);

        // Estimate gas
        const gasEstimate = await wallet.estimateGas({
          to: CONTRACT_ADDRESS,
          data: data,
        });
        console.log(`⛽ Estimated gas: ${gasEstimate.toString()}`);

        // Send transaction
        const tx = await wallet.sendTransaction({
          to: CONTRACT_ADDRESS,
          data: data,
          gasLimit: (gasEstimate * 120n) / 100n, // Add 20% buffer
        });

        console.log(`📤 Transaction sent: ${tx.hash}`);
        console.log("⏳ Waiting for confirmation...");

        const receipt = await tx.wait();
        console.log(
          `✅ Batch ${i + 1} confirmed! Gas used: ${receipt.gasUsed.toString()}`
        );

        // Small delay between batches
        if (i < batches.length - 1) {
          console.log("⏸️  Waiting 2 seconds before next batch...");
          await new Promise((resolve) => setTimeout(resolve, 2000));
        }
      } catch (error) {
        console.error(`❌ Error processing batch ${i + 1}:`, error.message);
        throw error;
      }
    }

    // Verify final count
    const iface = new ethers.Interface([
      `function ${GET_COUNT_SIG} view returns (uint256)`,
    ]);
    const countData = iface.encodeFunctionData("getEligibleAddressCount", []);
    const countResult = await provider.call({
      to: CONTRACT_ADDRESS,
      data: countData,
    });
    const totalCount = iface.decodeFunctionResult(
      "getEligibleAddressCount",
      countResult
    )[0];

    console.log(
      `\n🎉 Process completed! Total eligible addresses: ${totalCount.toString()}`
    );

    // Close WebSocket connection
    provider.destroy();
  } catch (error) {
    console.error("💥 Error:", error);
    process.exit(1);
  }
}

function readCSVFile(filePath) {
  return new Promise((resolve, reject) => {
    const results = [];

    if (!fs.existsSync(filePath)) {
      reject(new Error(`CSV file not found: ${filePath}`));
      return;
    }

    fs.createReadStream(filePath)
      .pipe(csv())
      .on("data", (data) => {
        // Expecting CSV columns: address, amount
        results.push({
          address: data.address.trim(),
          amount: parseFloat(data.amount),
        });
      })
      .on("end", () => {
        resolve(results);
      })
      .on("error", (error) => {
        reject(error);
      });
  });
}

function validateBeneficiaries(beneficiaries) {
  console.log("🔍 Validating beneficiary data...");

  for (let i = 0; i < beneficiaries.length; i++) {
    const beneficiary = beneficiaries[i];

    // Validate address
    if (!ethers.isAddress(beneficiary.address)) {
      throw new Error(
        `Invalid address at row ${i + 1}: ${beneficiary.address}`
      );
    }

    // Validate amount
    if (!beneficiary.amount || beneficiary.amount <= 0) {
      throw new Error(`Invalid amount at row ${i + 1}: ${beneficiary.amount}`);
    }
  }

  console.log("✅ All beneficiary data is valid");
}

function createBatches(array, batchSize) {
  const batches = [];
  for (let i = 0; i < array.length; i += batchSize) {
    batches.push(array.slice(i, i + batchSize));
  }
  return batches;
}

// Run the script
addBeneficiariesFromCSV();
