import axios from "axios";
import dayjs from "dayjs";
import { MERCHANT_ID, VEHICLE_TYPE } from "./src/constants.mjs";
import minimist from "minimist";

const isDebug = process.env.DEBUG === "true";
const isVerbose = process.env.VERBOSE === "true";

const httpClient = axios.create({
    baseURL: "https://tpm-api.letspark.com.hk/v2",
    timeout: 10000,
});

if (isDebug) {
    httpClient.interceptors.request.use((config) => {
        console.log("Request:", config.method.toUpperCase(), config.url, config.params);
        return config;
    });

    httpClient.interceptors.response.use(
        (response) => {
            console.log("Response:", response.status);
            if (isVerbose) {
                console.log("Response Data:", response.data);
            }
            return response;
        },
        (error) => {
            console.error("Error:", error.response ? error.response.status : error.message);
            return Promise.reject(error);
        },
    );
}

async function* queryAvailableLot(carparkId, targetCarType) {
    const start = dayjs(new Date());
    let end = start.endOf("month");

    // if less than 7 days, count next month's end
    if (end.diff(start, "day") < 7) {
        end = end.add(1, "month").endOf("month");
    }

    const { data: spaceDetailsResponse } = await httpClient.get("/servicePlan", {
        params: {
            Merchant: MERCHANT_ID,
            _populate: "Icon quota VehicleTypes",
            Carpark: carparkId,
            type: "monthly",
            status: "active",
            from: start.toISOString(),
            to: end.toISOString(),
        },
    });

    for (const record of spaceDetailsResponse.records) {
        // const hasQuota = record.availability.quota > 0;
        const hasQuota = record.availability.isAvailable;
        const isTargetVehicleType = record.VehicleTypes.some((v) => v._id === targetCarType);

        if (isTargetVehicleType && hasQuota) {
            yield {
                price: record.unitPrice,
            };
        }
    }
}

const main = async (targetCarType, parseMode) => {
    // https://api-enterprise.letspark.com.hk/api/spaces/v2/5d6faa5ae250c83ffe1e5714
    const { data: spacePaginationResponse } = await httpClient.get("/carpark", {
        params: {
            Merchant: MERCHANT_ID,
            type: "casual",
            _sort: "name.en",
            status: "active",
        },
    });

    const jobs = spacePaginationResponse.records.map(async ({ _id: carparkId, name, address }) => {
        const availableLots = [];

        for await (const { price } of queryAvailableLot(carparkId, targetCarType)) {
            availableLots.push({
                address_tc: address.line.zh,
                name_tc: name.zh,
                price,
                url: `https://www.impark.com.hk/carparkdetail/${carparkId}`,
            });
        }

        return availableLots;
    });

    const availableLotsArr = await Promise.all(jobs);
    const availableSpaces = availableLotsArr.flatMap((arr) => arr);

    const sortedAvailableSpaces = availableSpaces
        .filter((res) => !!res)
        .sort((a, b) => (a.price > b.price ? -1 : 1));

    for (const {
        address_tc,
        //  name_tc,
        price,
        url,
    } of sortedAvailableSpaces) {
        if (parseMode === "md") {
            console.log(`- ${address_tc} - HK$${price} - [Link](${url})`);
        } else if (parseMode === "html") {
            console.log(`${address_tc} - HK$${price} - <a href="${url}">Link</a>`);
        } else {
            console.log(address_tc, price, url);
        }
    }
};

const argv = minimist(process.argv.slice(2));
const targetCarTypeInput = argv._[0]; // Get the first positional argument
const parseMode = argv.parseMode || "text"; // Default to "text" if not provided

const targetCarTypeMap = {
    26: VEHICLE_TYPE.MOTORCYCLE,
    46: VEHICLE_TYPE.PRIVATE_CAR,
};

const targetCarType = targetCarTypeMap[targetCarTypeInput];

if (!targetCarType) {
    console.log("unknown target car type");
    process.exit(1);
}

await main(targetCarType, parseMode);
