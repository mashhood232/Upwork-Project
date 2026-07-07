chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {

    if (request.action === "extractData") {

        // =========================
        // JOB TITLE
        // =========================

        let title = "No title found";

        const headings = document.querySelectorAll("h1, h2, h3, h4");

        headings.forEach((heading) => {

            const text = heading.innerText?.trim();

            if (
                text &&
                text.length > 15 &&
                text.length < 120 &&
                !text.toLowerCase().includes("jobs you might like") &&
                !text.toLowerCase().includes("best matches")
            ) {

                if (title === "No title found") {
                    title = text;
                }
            }
        });

        // =========================
        // DESCRIPTION
        // =========================

        let description = "No description found";

        const possibleContainers = [

            document.querySelector('[data-test="job-description-text"]'),

            document.querySelector('.job-description'),

            document.querySelector('[class*="description"]'),

            document.querySelector('article')
        ];

        for (const container of possibleContainers) {

            if (
                container &&
                container.innerText &&
                container.innerText.length > 100
            ) {

                description = container.innerText.trim();

                break;
            }
        }

        // Clean description
        description = description
            .replace(/\n+/g, '\n')
            .replace(/Apply now/gi, '')
            .replace(/Payment verified/gi, '')
            .trim();

        // =========================
        // PAGE TEXT
        // =========================

        const pageText = document.body.innerText;

        // =========================
        // CLIENT SPENT
        // =========================

        const spentMatch =
            pageText.match(/\$\d+[Kk]?\+?\s+spent/);

        const clientSpent =
            spentMatch ? spentMatch[0] : "Unknown";

        // =========================
        // CLIENT RATING
        // =========================

        const ratingMatch =
            pageText.match(/Rating is\s+\d+(\.\d+)?/);

        const clientRating =
            ratingMatch ? ratingMatch[0] : "Unknown";

        // =========================
        // PAYMENT VERIFIED
        // =========================

        const paymentVerified =
            pageText.includes("Payment verified")
                ? "Verified"
                : "Not verified";

        // =========================
        // REVIEWS
        // =========================

        const reviews = [];

        const allParagraphs = document.querySelectorAll("p");

        allParagraphs.forEach((p) => {

            const text = p.innerText?.trim();

            if (
                text &&
                text.length > 40 &&
                text.length < 300 &&
                !text.includes("Find jobs") &&
                !text.includes("Connects")
            ) {
                reviews.push(text);
            }
        });

        // =========================
        // FINAL RESPONSE
        // =========================

        sendResponse({

            title,

            description: description.substring(0, 2000),

            clientSpent,

            clientRating,

            paymentVerified,

            reviews: reviews.slice(0, 5)
        });
    }

    return true;
});