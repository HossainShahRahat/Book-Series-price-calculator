# BookOwlsBD Series Price Tracker

A small Chrome extension that collects Paperback and Hardcover prices from BookOwlsBD product pages, stores books under a named series, totals each format, and calculates discounted totals from a percentage you enter.

## Install in Chrome

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Choose **Load unpacked** and select this folder.
4. Open a BookOwlsBD series product or collection page and click the extension icon. The tracker opens in Chrome's right-hand Side Panel and stays open as you browse.
5. Choose **Use as series** (or **New**) to create/select the series.
6. Visit each individual book product page and choose **Add book to series**.
7. Set the default discount percentage, such as `5` for 5% off. It applies to the current series and becomes the default for future series.

The extension reads Shopify's `/products/<handle>.js` variant data. It keeps only one working series in temporary browser-session storage; starting another series replaces it. The default discount percentage is saved in Chrome so it remains your default. It does not change anything on the store.
