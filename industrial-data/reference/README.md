# Reference data bundled with the pipeline

| File | What | Source | Licence |
|---|---|---|---|
| `brick_kilns_igp.csv.gz` | 22,459 brick kilns in the Indo-Gangetic plain (Uttar Pradesh, Bihar, West Bengal, Haryana, Punjab and neighbours): id, location, kiln technology (FCBK = fixed chimney bull's trench, Zigzag), state, status | APAD Asset Data, IGP brick kilns, `Brick_Kilns_IND_coal.csv` from the AWS Open Data Registry (`s3://assetdata-igp/asset_igp_csvs/`), documented at https://github.com/APAD2024/APAD-Asset-Data and https://doi.org/10.1038/s41597-025-05148-9 | CC BY 4.0 |

Only the India rows and the columns above are kept. Kiln locations come from satellite-image detection and include some errors; a match is evidence, not a site visit.
