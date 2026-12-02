
import axios from "axios";
import Analytics from "../models/analytics.model.js";
import GoogleBusinessConnection from "../models/googleBusinessConnection.model.js";
import GoogleBusinessLocation from "../models/googleBusinessLocation.model.js";
import { getGoogleBusinessAccessToken } from "./google-business.service.js";
import { decryptGoogleBusinessToken } from "./google-business-crypto.service.js";




const syncInstagramAnalytics = async ({ businessId, socialAccount }) => {
    if (
        !businessId ||
        !socialAccount?.platformAccountId ||
        !socialAccount?.accessToken
    ) {
        throw new Error("Instagram account details are incomplete");
    }

    // Use the last 7 complete UTC days, excluding the most
    // recent 2 days because Instagram insights can be delayed.
    const periodEnd = new Date();
    periodEnd.setUTCDate(periodEnd.getUTCDate() - 2);
    periodEnd.setUTCHours(23, 59, 59, 0);

    const periodStart = new Date(periodEnd);
    periodStart.setUTCDate(periodStart.getUTCDate() - 6);
    periodStart.setUTCHours(0, 0, 0, 0);

    const response = await axios.get(
        `https://graph.instagram.com/v26.0/${socialAccount.platformAccountId}/insights`,
        {
            params: {
                metric: "reach,views,accounts_engaged,total_interactions",
                period: "day",
                metric_type: "total_value",
                since: Math.floor(periodStart.getTime() / 1000),
                until: Math.floor(periodEnd.getTime() / 1000),
                access_token: socialAccount.accessToken,
            },
        }
    );

    let recordsSaved = 0;

    for (const metricData of response.data.data || []) {
        const rawValue = metricData.total_value?.value;

        // Missing metrics are unavailable, not zero.
        if (rawValue === undefined || rawValue === null) {
            continue;
        }

        const value = Number(rawValue);

        if (!Number.isFinite(value)) {
            continue;
        }

        await Analytics.findOneAndUpdate(
            {
                businessId,
                source: "instagram",
                metric: metricData.name,
                periodStart,
                periodEnd,
            },
            {
                $set: { value },
            },
            {
                upsert: true,
                returnDocument: "after",
                runValidators: true,
            }
        );

        recordsSaved++;
    }

    return {
        success: true,
        recordsSaved,
        periodStart,
        periodEnd,
    };
};


const syncFacebookAnalytics = async ({ businessId, socialAccount }) => {
    if (
        !businessId ||
        !socialAccount?.platformAccountId ||
        !socialAccount?.accessToken
    ) {
        throw new Error("Facebook Page details are incomplete");
    }

    // Use the last 7 complete UTC days, excluding the
    // most recent 2 days because insights can be delayed.
    const periodEnd = new Date();
    periodEnd.setUTCDate(periodEnd.getUTCDate() - 2);
    periodEnd.setUTCHours(23, 59, 59, 0);

    const periodStart = new Date(periodEnd);
    periodStart.setUTCDate(periodStart.getUTCDate() - 6);
    periodStart.setUTCHours(0, 0, 0, 0);

    const response = await axios.get(
        `https://graph.facebook.com/v26.0/${socialAccount.platformAccountId}/insights`,
        {
            params: {
                metric:
                    "page_media_view,page_post_engagements,page_views_total,page_follows",
                period: "day",
                since: Math.floor(periodStart.getTime() / 1000),
                until: Math.floor(periodEnd.getTime() / 1000),
                access_token: socialAccount.accessToken,
            },
        }
    );

    let recordsSaved = 0;

    for (const metricData of response.data.data || []) {
        for (const point of metricData.values || []) {
            if (point.value === undefined || point.value === null) {
                continue;
            }

            const value = Number(point.value);
            const metricPeriodEnd = new Date(point.end_time);

            if (
                !Number.isFinite(value) ||
                Number.isNaN(metricPeriodEnd.getTime())
            ) {
                continue;
            }

            const metricPeriodStart = new Date(metricPeriodEnd);
            metricPeriodStart.setUTCDate(
                metricPeriodStart.getUTCDate() - 1
            );

            await Analytics.findOneAndUpdate(
                {
                    businessId,
                    source: "facebook",
                    metric: metricData.name,
                    periodStart: metricPeriodStart,
                    periodEnd: metricPeriodEnd,
                },
                {
                    $set: { value },
                },
                {
                    upsert: true,
                    returnDocument: "after",
                    runValidators: true,
                }
            );

            recordsSaved++;
        }
    }

    return {
        success: true,
        recordsSaved,
        periodStart,
        periodEnd,
    };
};






const GOOGLE_BUSINESS_DAILY_METRICS = [
    "BUSINESS_IMPRESSIONS_DESKTOP_MAPS",
    "BUSINESS_IMPRESSIONS_DESKTOP_SEARCH",
    "BUSINESS_IMPRESSIONS_MOBILE_MAPS",
    "BUSINESS_IMPRESSIONS_MOBILE_SEARCH",
    "WEBSITE_CLICKS",
    "CALL_CLICKS",
    "BUSINESS_DIRECTION_REQUESTS",
    "MESSAGES_CLICKS",
];

const syncGoogleBusinessAnalytics = async ({ businessId, userId }) => {
    if (!businessId || !userId) {
        throw new Error("Google Business Profile details are incomplete.");
    }

    const [connection, mapping] = await Promise.all([
        GoogleBusinessConnection.findOne({ userId, status: "connected" }).select("+refreshTokenEncrypted"),
        GoogleBusinessLocation.findOne({ businessId, userId }),
    ]);

    if (!connection) {
        throw new Error("Connect Google Business Profile before syncing analytics.");
    }
    if (!mapping?.googleLocationName) {
        throw new Error("Link a Google Business Profile location to this business first.");
    }

    const accessToken = await getGoogleBusinessAccessToken(connection, decryptGoogleBusinessToken);
    const endDate = new Date();
    endDate.setUTCDate(endDate.getUTCDate() - 3);
    const startDate = new Date(endDate);
    startDate.setUTCDate(startDate.getUTCDate() - 89);

    const query = new URLSearchParams();
    for (const metric of GOOGLE_BUSINESS_DAILY_METRICS) query.append("dailyMetrics", metric);
    for (const [prefix, date] of [["dailyRange.startDate", startDate], ["dailyRange.endDate", endDate]]) {
        query.set(`${prefix}.year`, String(date.getUTCFullYear()));
        query.set(`${prefix}.month`, String(date.getUTCMonth() + 1));
        query.set(`${prefix}.day`, String(date.getUTCDate()));
    }

    const response = await axios.get(
        `https://businessprofileperformance.googleapis.com/v1/${mapping.googleLocationName}:fetchMultiDailyMetricsTimeSeries`,
        {
            headers: { Authorization: "Bearer " + accessToken },
            params: query,
            timeout: 30000,
        }
    );

    let recordsSaved = 0;
    for (const metricGroup of response.data?.multiDailyMetricTimeSeries || []) {
        for (const metricData of metricGroup.dailyMetricTimeSeries || []) {
            const metric = metricData.dailyMetric;
            for (const point of metricData.timeSeries?.datedValues || []) {
                const { year, month, day } = point.date || {};
                const value = point.value;
                if (!year || !month || !day || value === undefined || value === null) continue;
                const periodStart = new Date(Date.UTC(year, month - 1, day));
                if (!Number.isFinite(Number(value))) continue;
                const periodEnd = new Date(periodStart);
                periodEnd.setUTCDate(periodEnd.getUTCDate() + 1);

                await Analytics.findOneAndUpdate(
                    { businessId, source: "google_business", metric, periodStart, periodEnd },
                    { $set: { value: Number(value) } },
                    { upsert: true, returnDocument: "after", runValidators: true }
                );
                recordsSaved++;
            }
        }
    }

    return { success: true, recordsSaved, periodStart: startDate, periodEnd: endDate };
};

export {
    syncInstagramAnalytics,
    syncFacebookAnalytics,
    syncGoogleBusinessAnalytics,
};