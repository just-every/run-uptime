# Northstar Commerce UptimeRobot capture

Synthetic data modelled on the [UptimeRobot v3 OpenAPI document](https://cdn.uptimerobot.com/api/openapi.yaml). Each page is a saved response. Only `monitors.json` wraps multiple pages, in their saved order, in an array. The first monitor of the second page overlaps the previous page, modelling a duplicate capture. Two distinct monitor IDs also share a name.

| File | UptimeRobot API response | Input rows |
| --- | --- | --- |
| `monitors.json` | `GET /monitors` | 73 |
| `seats.json` | `GET /user/all-alert-contacts` | 12 seats, 14 nested contacts |
| `incidents.json` | `GET /incidents` | 18 |
| `incident-details.json` | `GET /incidents/780001` | 1 |
| `comments/780001.json` | `GET /incidents/780001/comments` | 2 |
| `status-pages.json` | `GET /psps` | 1 |
| `announcements.json` | `GET /psps/22001/announcements` | 2 |

It includes Unicode monitor names, keyword and contact names, a paused heartbeat, an unsupported monitor type, a duplicate alert contact, incident timestamps with offsets, a long comment, an incident pointing to a deleted monitor, a retired response download link, an archived announcement spanning the DST fall-back and a status page with subscriptions enabled. The published API provides the setting without the actual subscriber list. The extraction time used by the test is December 2, 2026 at 08:00 UTC.
