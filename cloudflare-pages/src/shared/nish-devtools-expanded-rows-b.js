const defineRows = (category, workspace, source) => source.trim().split(/\r?\n/).filter(Boolean).map(line => {
  const [slug, title, description] = line.split("|");
  return { slug, title, description, category, workspace };
});

export const EXPANDED_ROWS_B = Object.freeze([
  ...defineRows("Video & Audio", "media", `
audio-waveform-analyzer|Audio Waveform Analyzer|Decode a local audio file and inspect its waveform, duration, peak, and average level.
audio-normalizer|Audio Peak Normalizer|Normalize a local audio file to a chosen peak level and export a WAV copy.
audio-fade-in-editor|Audio Fade-In Editor|Apply a smooth fade-in to a selected portion of a local audio track.
audio-fade-out-editor|Audio Fade-Out Editor|Apply a gradual fade-out to the end of a local audio track.
audio-fade-shape-editor|Audio Fade Curve Editor|Choose fade-in and fade-out durations and preview the shaped audio envelope.
audio-silence-trimmer|Audio Silence Trimmer|Trim quiet leading and trailing sections from a locally decoded audio file.
audio-noise-gate|Audio Noise Gate|Reduce low-level audio sections below an adjustable threshold in a new WAV export.
audio-declicker|Audio Click Reducer|Soften isolated sharp sample spikes in decoded audio with a conservative local repair.
audio-mono-mixdown|Stereo to Mono Mixer|Combine local stereo channels into a balanced mono WAV file.
audio-stereo-widener|Stereo Width Adjuster|Adjust the side-channel width of a stereo recording with a safe local preview.
audio-channel-balance|Left and Right Audio Balance|Shift audio level between left and right channels and export a new WAV.
audio-channel-mixer|Audio Channel Mixer|Choose how to mix left and right input channels into a local stereo or mono file.
audio-lowpass-filter|Audio Low-Pass Filter|Reduce high-frequency content in a local recording with an adjustable low-pass filter.
audio-highpass-filter|Audio High-Pass Filter|Reduce low-frequency rumble in local audio using a selectable high-pass cutoff.
audio-equalizer|Three-Band Audio Equalizer|Adjust bass, mid, and treble bands for a local audio preview and WAV export.
audio-echo-delay|Audio Echo and Delay Effect|Add a configurable local echo with feedback and wet/dry mix controls.
audio-room-reverb|Audio Room Reverb Effect|Blend a short generated impulse response into a local recording for a room-like effect.
audio-dynamic-compressor|Audio Dynamic Compressor|Set threshold and ratio controls for a basic browser-side audio dynamics pass.
audio-peak-limiter|Audio Peak Limiter|Limit sample peaks to a chosen ceiling and export a clipped-peak-safe WAV copy.
audio-tempo-adjuster|Audio Tempo Adjuster|Change playback rate locally and export a new WAV with the resulting pitch shift.
audio-loop-maker|Audio Loop Maker|Repeat a chosen segment of a local audio file with an optional short crossfade.
audio-crossfade-joiner|Audio Crossfade Joiner|Join two local audio files with a short overlap and smooth crossfade.
audio-metadata-inspector|Audio File Metadata Inspector|Inspect browser-readable audio duration, sample rate, channels, and file size locally.
audio-sample-rate-converter|Audio Sample Rate Converter|Resample a decoded local recording to a selected standard sample rate.
audio-loudness-meter|Audio Loudness and Peak Meter|Measure approximate peak and RMS loudness levels for an uploaded audio file.
video-thumbnail-capture|Video Thumbnail Capture Studio|Seek through a local video preview and save the current frame as a PNG image.
video-snapshot-sequence|Video Snapshot Sequence Maker|Capture a sequence of evenly spaced still frames from a short local video.
video-aspect-crop-studio|Video Aspect Ratio Crop Preview|Choose a common output ratio and preview a centered crop of a local video.
video-letterbox-preview|Video Letterbox and Pillarbox Preview|Preview how a local clip fits inside a selected canvas without stretching it.
video-color-grade-studio|Video Color Grade Preview|Adjust brightness, contrast, and saturation on a local video playback preview.
video-grayscale-filter|Video Grayscale Preview|Watch a local video in grayscale and export a browser-recorded filtered copy.
video-sepia-filter|Video Sepia Preview|Preview a warm sepia video look and export a new local browser-supported copy.
video-brightness-studio|Video Brightness Adjuster|Set a live video brightness level and record a filtered local copy.
video-contrast-studio|Video Contrast Adjuster|Tune contrast on a local video preview before browser-side recording.
video-mirror-studio|Video Mirror Preview|Flip the local video horizontally or vertically in the preview and exported copy.
video-mosaic-maker|Video Mosaic Effect|Preview a pixelated local video and record a short mosaic-style copy in this tab.
video-fade-transition|Video Fade Transition Maker|Add a short fade at the start and end of a local video clip.
video-slow-motion-editor|Video Slow-Motion Editor|Set a playback-rate multiplier and record a slower local clip.
video-timelapse-editor|Video Timelapse Maker|Create a faster local video copy by recording a selected playback speed.
video-loop-maker|Video Loop Maker|Repeat a short local clip a chosen number of times in a browser recording.
video-picture-in-picture|Video Picture-in-Picture Preview|Preview a local video with a smaller inset layout and save a short composition.
video-side-by-side-layout|Side-by-Side Video Layout|Combine two local video previews into a split-screen browser recording.
video-watermark-overlay|Video Text Watermark Overlay|Overlay a short label on a local video preview and record the result.
video-caption-overlay|Video Caption Overlay Studio|Place a caption over a local video preview and record the captioned clip.
video-storyboard-exporter|Video Storyboard Exporter|Capture evenly spaced frames from a local clip and bundle them into a contact-sheet image.
`),
  ...defineRows("Calculators", "calculator", `
percent-change-calculator|Percent Change Calculator|Calculate the percentage increase or decrease between two numeric values.
percentage-split-calculator|Percentage Split Calculator|Split a total into configurable percentages and verify the parts add up.
ratio-simplifier|Ratio Simplifier|Reduce an integer ratio to its lowest terms and show equivalent ratios.
proportion-solver|Proportion Solver|Solve a missing value in a simple proportion with a step-by-step numeric result.
fraction-simplifier|Fraction Simplifier|Reduce a fraction and show its decimal and mixed-number forms.
fraction-arithmetic-calculator|Fraction Arithmetic Calculator|Add, subtract, multiply, or divide two fractions using exact integer arithmetic.
average-median-mode-calculator|Average Median and Mode Calculator|Calculate mean, median, mode, range, and count from a numeric list.
weighted-average-calculator|Weighted Average Calculator|Calculate a weighted mean from value and weight pairs.
standard-deviation-calculator|Standard Deviation Calculator|Calculate population or sample variance and standard deviation for a data list.
random-range-generator|Random Number Range Generator|Create a batch of secure random integers between an inclusive minimum and maximum.
tip-and-tax-calculator|Tip and Tax Calculator|Estimate a tip, tax, and final bill total from a meal amount and rate.
bill-split-calculator|Bill Split Calculator|Divide a bill across people with an optional tip and per-person total.
discount-price-calculator|Discount Price Calculator|Calculate a sale price and savings from the original price and discount percent.
sales-tax-calculator|Sales Tax Calculator|Estimate sales tax and tax-inclusive totals from a price and tax rate.
simple-interest-calculator|Simple Interest Calculator|Estimate simple interest and the total balance from principal, rate, and time.
compound-interest-calculator|Compound Interest Calculator|Project compound growth with adjustable rate, compounding frequency, and deposits.
loan-payment-estimator|Loan Payment Estimator|Estimate monthly payments and total interest for a fixed-rate loan.
mortgage-payment-estimator|Mortgage Payment Estimator|Estimate principal-and-interest payments for a home loan and term.
savings-goal-planner|Savings Goal Planner|Estimate the monthly contribution needed to reach a savings target by a date.
inflation-adjustment-calculator|Inflation Adjustment Calculator|Convert a historical amount into an estimated value using a supplied inflation rate.
markup-margin-calculator|Markup and Margin Calculator|Convert between cost, selling price, markup, and gross margin percentages.
unit-price-comparator|Unit Price Comparator|Compare two package prices by cost per unit to find the better value.
break-even-calculator|Break-Even Point Calculator|Estimate units and revenue needed to cover fixed and variable costs.
roi-calculator|Return on Investment Calculator|Calculate ROI percentage and net return from an investment and its outcome.
hourly-salary-converter|Hourly and Annual Salary Converter|Convert hourly pay to annual salary using hours per week and paid weeks.
overtime-pay-calculator|Overtime Pay Calculator|Estimate regular, overtime, and total earnings from hours and pay rates.
work-hours-calculator|Work Hours Calculator|Add shift start, end, and unpaid break times to calculate payable hours.
time-duration-calculator|Time Duration Calculator|Add or subtract hours, minutes, and seconds and show the normalized duration.
pace-and-split-calculator|Running Pace and Split Calculator|Convert distance and finish time into pace and interval split estimates.
speed-distance-time-calculator|Speed Distance Time Calculator|Solve speed, distance, or travel time when the other two values are known.
fuel-cost-trip-calculator|Fuel Cost per Trip Calculator|Estimate fuel use and cost from distance, efficiency, and fuel price.
car-trip-cost-estimator|Road Trip Cost Estimator|Estimate a driving trip budget from distance, mileage, fuel price, and tolls.
bmi-calculator|BMI Calculator|Calculate body mass index from height and weight with an educational, non-diagnostic range.
bmr-calculator|Basal Metabolic Rate Estimator|Estimate resting energy needs from age, height, weight, and a selected formula.
hydration-reminder-estimator|Daily Hydration Estimate|Create a simple water-intake reminder estimate from body weight and activity level.
macro-ratio-calculator|Macro Ratio Calculator|Split a chosen daily calorie target into protein, carbohydrate, and fat grams.
area-volume-calculator|Area and Volume Calculator|Calculate area or volume for common rectangles, circles, and box dimensions.
triangle-solver|Right Triangle Calculator|Solve missing right-triangle sides and angles from the provided dimensions.
circle-calculator|Circle Measurement Calculator|Calculate a circle's radius, diameter, circumference, and area from one value.
room-paint-estimator|Room Paint Quantity Estimator|Estimate wall area, coats, and paint volume from room dimensions and coverage.
`),
  ...defineRows("Privacy & Security", "security", `
hmac-generator|HMAC Message Authentication Code Generator|Create an HMAC digest from a local message and secret key using Web Crypto.
secure-token-generator|Secure Random Token Generator|Generate a cryptographically random URL-safe token with a chosen byte length.
passphrase-generator|Memorable Passphrase Generator|Create a random multi-word passphrase locally with browser cryptographic randomness.
uuid-v7-generator|UUID Version 7 Generator|Create sortable UUID version 7 identifiers using the current time and secure randomness.
uuid-validator|UUID Format Validator|Check UUID syntax, version, and variant bits without sending the value anywhere.
base32-encoder|Base32 Encoder and Decoder|Encode text or decode a Base32 value locally with strict input validation.
base58-encoder|Base58 Encoder and Decoder|Convert bytes to and from the Base58 alphabet used in compact identifiers.
pii-redactor|Personal Information Redactor|Find and mask likely emails, phone numbers, and account-like identifiers in local text.
credit-card-number-checker|Payment Card Number Format Checker|Check digit count and Luhn checksum locally; do not enter a real card number on a shared device.
iban-validator|IBAN Checksum Validator|Normalize an IBAN and validate its structure and mod-97 checksum in this browser.
local-secret-scanner|Local Source Secret Scanner|Scan pasted code for common token and private-key patterns without uploading source.
file-integrity-report|Local File Integrity Report|Generate SHA-256, byte count, and file details for a local file.
file-hash-comparator|File Hash Comparator|Hash two local files and compare whether their SHA-256 digests match.
local-image-metadata-report|Local Image Metadata Report|Inspect local image dimensions, type, file size, and available metadata markers.
cookie-consent-policy-builder|Cookie Notice Policy Builder|Compose a concise cookie notice and category checklist for a website draft.
csp-header-generator|Content Security Policy Builder|Create a Content-Security-Policy header draft from selected source directives.
permissions-policy-builder|Permissions Policy Header Builder|Compose a browser Permissions-Policy header from feature allowlists.
csp-policy-auditor|CSP Policy Text Auditor|Inspect a pasted CSP header for wildcard sources and risky directive combinations.
tls-cipher-suite-reference|TLS Cipher Suite Reference|Search a built-in reference list of common TLS cipher names and safety notes.
password-policy-checker|Password Policy Checklist|Check a locally typed sample against length, character, and repetition rules.
otp-auth-uri-builder|Offline OTP Setup URI Builder|Create an otpauth URI from issuer, account label, and a local Base32 secret.
key-fingerprint-inspector|Public Key Fingerprint Viewer|Calculate SHA-256 fingerprints for a locally pasted public key or selected file.
token-format-inspector|Token Structure Inspector|Inspect token sections and encodings without verifying signatures or trusting claims.
secure-random-byte-generator|Secure Random Bytes Generator|Generate random bytes from the browser crypto API and export hex or Base64.
file-signature-inspector|File Signature Inspector|Compare a local file's leading bytes to common file signatures and report likely type.
`),
]);
