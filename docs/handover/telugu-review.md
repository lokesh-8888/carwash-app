# Telugu Worker UI Review (DRAFT)

> **Instructions for native Telugu reviewer:**
> Every Telugu line below is machine-drafted (`DRAFT`) and **must be reviewed before real pilot use**.
> Check that each line reads naturally for car-wash workers on a phone. Leave `{count}`, `{time}` placeholders intact.
> In the **OK / change to** column, write `OK` if accurate, or write the exact corrected Telugu text.
> Keep any marked-up working copy offline in `private/` if you add notes, or update `web/shared/lang/te.json` cleanly.

| Key | English Text | Telugu Text (DRAFT) | OK / change to |
| :--- | :--- | :--- | :--- |
| `app_title` | Wash Log | వాష్ లాగ్ | |
| `lang_toggle` | తెలుగు | English | |
| `today_count` | Today: {count} washes | ఈ రోజు: {count} వాష్‌లు | |
| `pending_count` | Pending: {count} | పెండింగ్: {count} | |
| `offline_banner` | Offline — washes will save on phone and upload automatically. | నెట్ లేదు — ఫోన్‌లో సేవ్ అవుతుంది, నెట్ రాగానే అప్‌లోడ్ అవుతుంది. | |
| `update_banner` | Update available — tap to reload | కొత్త అప్‌డేట్ సిద్ధంగా ఉంది — రీలోడ్ చేయడానికి నొక్కండి | |
| `login_title` | Worker Sign In | వర్కర్ లాగిన్ | |
| `login_name_label` | Your Name | మీ పేరు | |
| `login_name_placeholder` | Enter your name | మీ పేరు రాయండి | |
| `login_pin_label` | 4-Digit PIN | 4 అంకెల పిన్ | |
| `login_pin_placeholder` | 4 digits | 4 అంకెలు | |
| `login_submit` | Sign In | లాగిన్ | |
| `login_signing_in` | Signing in... | లాగిన్ అవుతోంది... | |
| `logout_btn` | Sign Out | లాగౌట్ | |
| `nav_today` | Today | ఈ రోజు | |
| `nav_late` | Forgot to Log | నిన్నటిది మర్చిపోయాను | |
| `nav_refresh` | Refresh | రిఫ్రెష్ | |
| `late_badge` | Late (Yesterday) | నిన్నటిది (లేట్) | |
| `search_label` | Search last 4 digits | చివరి 4 అంకెలు వెతకండి | |
| `search_placeholder` | Type last 4 digits (e.g. 4521) | చివరి 4 అంకెలు (ఉదా: 4521) | |
| `vehicle_car` | Car | కారు | |
| `vehicle_bike` | Bike | బైక్ | |
| `status_done` | Done | పూర్తయింది | |
| `status_queued` | Queued | క్యూలో ఉంది | |
| `status_uploading` | Uploading... | అప్‌లోడ్ అవుతోంది... | |
| `status_washed_at` | Washed {time} | {time} కి కడిగారు | |
| `empty_list` | No vehicles found. | వాహనాలు దొరకలేదు. | |
| `confirm_wash_again` | Already washed ({time}). Wash again? | ఇప్పటికే కడిగారు ({time}). మళ్ళీ కడగాలా? | |
| `confirm_already_washed` | Another worker already logged this vehicle at {time}. Wash again? | మరొక వర్కర్ {time} కి లాగ్ చేశారు. మళ్ళీ కడగాలా? | |
| `btn_retry` | Retry | మళ్ళీ ప్రయత్నించండి | |
| `btn_retry_now` | Retry Now | ఇప్పుడే పంపండి | |
| `btn_discard` | Discard | తొలగించండి | |
| `confirm_discard` | Discard this failed wash? It will not be saved. | ఈ వాష్‌ను తొలగించాలా? ఇది సేవ్ అవ్వదు. | |
| `problems_title` | Problems (Needs Attention) | సమస్యలు (చూడండి) | |
| `queue_warn_50` | Queue has {count} pending washes. Please connect to internet soon. | క్యూలో {count} వాష్‌లు పెండింగ్‌లో ఉన్నాయి. దయచేసి నెట్ ఆన్ చేయండి. | |
| `idb_unavailable` | Phone storage is unavailable. Cannot queue washes offline. | ఫోన్ స్టోరేజ్ అందుబాటులో లేదు. ఆఫ్‌లైన్ సేవ్ సాధ్యం కాదు. | |
| `err_BAD_REQUEST` | Invalid input. Please check and try again. | తప్పు సమాచారం. దయచేసి మళ్ళీ ప్రయత్నించండి. | |
| `err_NOT_FOUND` | Vehicle not found or inactive. | వాహనం లేదు లేదా ఆపివేయబడింది. | |
| `err_ALREADY_WASHED` | This vehicle was already washed today. | ఈ వాహనం ఈ రోజు ఇప్పటికే కడగబడింది. | |
| `err_NOT_ALLOWED` | Not allowed. Please sign in again. | అనుమతి లేదు. దయచేసి మళ్ళీ లాగిన్ చేయండి. | |
| `err_UNAUTHENTICATED` | Session expired or wrong name/PIN. Please sign in. | లాగిన్ గడువు ముగిసింది లేదా పేరు/పిన్ తప్పు. మళ్ళీ లాగిన్ చేయండి. | |
| `err_BUSY` | Server is busy. Will retry automatically. | సర్వర్ బిజీగా ఉంది. మళ్ళీ ప్రయత్నిస్తుంది. | |
| `err_LOCKED` | Too many wrong PINs. Wait 15 minutes and try again. | చాలాసార్లు తప్పు పిన్ వేశారు. 15 నిమిషాలు ఆగండి. | |
| `err_SERVER_ERROR` | Server error. Will retry. | సర్వర్ సమస్య. మళ్ళీ ప్రయత్నిస్తుంది. | |
| `err_NETWORK_ERROR` | No internet. Saved on phone — will upload automatically. | నెట్ లేదు. ఫోన్‌లో సేవ్ అయింది — నెట్ రాగానే అప్‌లోడ్ అవుతుంది. | |
| `err_TIMEOUT` | Connection timed out. Saved on phone — will retry. | సమయం ముగిసింది. ఫోన్‌లో సేవ్ అయింది — మళ్ళీ ప్రయత్నిస్తుంది. | |
| `err_PHOTO_TOO_LARGE` | Photo is over 300 KB even after compression. Please retake closer. | ఫోటో 300 KB కంటే పెద్దదిగా ఉంది. దగ్గరగా మళ్ళీ తీయండి. | |
| `err_GENERIC` | Something went wrong. Please tap Retry. | ఏదో తప్పు జరిగింది. మళ్ళీ ప్రయత్నించండి. | |
