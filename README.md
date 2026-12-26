# Forever: Online Store and Quick-Commerce Platform

A full-stack shopping platform with two parts: a fashion store, and **Forever Minutes**, a quick-commerce module where nearby stores pack orders and riders deliver them with live tracking on a map.

Four React apps (customer, admin, store, rider) share one Node.js backend.

![Customer app home page](docs/storefront.png)

## Problem statement

Quick delivery needs four groups of people to see the same order at the same moment: the customer, the store, the rider and the admin. The hard part is assignment. Each order should go to the nearest free rider, never to two riders at once, and it must not be lost when nobody is available or the server restarts.

## Key features

**Store**
- Product listing, search, filters and cart
- Cash on delivery and Stripe checkout, with the order total calculated on the server
- Admin panel for products and orders

**Forever Minutes**
- Nearby store search, based on each store's delivery radius
- Rider assignment: a queue per store offers each order to the nearest online rider, then to the next one if it is rejected
- Live rider location, remaining distance and ETA over Socket.IO, shown on Leaflet maps
- Store panel with packing status, daily product sales and month-to-date totals
- Saved addresses, coupons, wallet balance and in-app notifications

## Technology stack

| Area | Tools |
|---|---|
| Frontend | React, Vite, Tailwind CSS, React Router, Leaflet |
| Backend | Node.js, Express, Socket.IO |
| Database | MongoDB with Mongoose |
| Auth | JWT with separate customer, rider, store and admin access; bcrypt |
| Services | Stripe (payments), Cloudinary (images) |
| Tooling | Docker Compose, ESLint, Node test runner |

## System architecture

```mermaid
flowchart LR
  C[Customer app] --> API
  A[Admin app] --> API
  S[Store app] --> API
  R[Rider app] --> API
  API[Express API + Socket.IO] --> DB[(MongoDB)]
  API --> Q[Rider assignment queue, one per store]
  Q --> DB
  API --> ST[Stripe]
  API --> CL[Cloudinary]
```

**How an order gets a rider**

1. A new order joins its store's queue.
2. The queue finds the nearest online rider of that store (Haversine distance).
3. An atomic MongoDB update reserves the order for that rider, so it cannot be offered twice.
4. If the rider rejects it, the next nearest rider gets the offer. If nobody is free, the order waits and is retried.
5. After a restart, waiting orders are loaded again from MongoDB.

> The queue runs in memory, so the backend must run as a single process. An earlier version used BullMQ and Redis. The Redis connection file and packages are still in the repo but the running code does not use them.

## Folder structure

```
backend/
  controllers/ models/ routes/   store features
  modules/minutes/               stores, orders, queue, coupons, wallet
  modules/rider/ store/          rider and store accounts
  modules/tracking/              distance, ETA and live location
  modules/notification/
  socket/                        Socket.IO setup and authentication
  __tests__/
frontend/   customer app
admin/      admin panel
store/      store panel
rider/      rider app
```

## Installation

You need Node.js 22+ and MongoDB.

```bash
git clone https://github.com/anuptiwari7033/Forever.git
cd Forever

# backend, http://localhost:4000
cd backend
cp .env.example .env      # then fill in the values
npm install
npm run dev
```

Run each app in its own terminal (`frontend`, `admin`, `store`, `rider`):

```bash
cd frontend
cp .env.example .env
npm install
npm run dev
```

To run the backend and database with Docker, fill in `backend/.env`, then run `docker compose up --build`.

Run the backend tests with `npm test` in `backend`. They need no database or Stripe account.

## Environment variables

**backend/.env**

| Name | Purpose |
|---|---|
| `PORT` | API port, 4000 by default |
| `MONGODB_URI` | MongoDB connection string |
| `JWT_SECRET` | Long random string that signs logins |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Admin panel login |
| `CLOUDINARY_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_SECRET_KEY` | Image uploads |
| `STRIPE_SECRET_KEY` | Stripe checkout; use a test key locally |

**Each React app**: `VITE_BACKEND_URL`, for example `http://localhost:4000`.

## API overview

Send the JWT in a `token` header.

| Method | Path | Access | Purpose |
|---|---|---|---|
| POST | `/api/user/register`, `/api/user/login` | Public | Customer accounts |
| GET | `/api/product/list` | Public | All products |
| POST | `/api/cart/add`, `/update`, `/get` | Customer | Cart |
| POST | `/api/order/place`, `/api/order/stripe` | Customer | Place an order |
| POST | `/api/order/verifystripe` | Customer | Confirm payment with Stripe |
| GET | `/api/minutes/store/nearby` | Public | Stores that deliver to a location |
| POST | `/api/minutes/order/place`, `/cancel` | Customer | Quick-commerce orders |
| GET | `/api/tracking/live/:orderId` | Customer | Current order location |
| POST | `/api/rider/toggle-status` | Rider | Go online or offline |
| POST | `/api/rider/order/accept`, `/reject`, `/pickup`, `/delivered` | Rider | Delivery steps |
| POST | `/api/store/order/mark-packed` | Store | Mark an order as packed |
| POST | `/api/store/sales/daily`, `/monthly` | Store | Sales reports |

**Socket events:** `rider-connected`, `store-connected`, `customer-connected` (all need a token), `join-order`, `location-update`, `new-order`, `order-status-update`.

## Future improvements

- Calculate Forever Minutes order totals on the server, as the main store already does
- Connect the "Pay online" and "Wallet" options in Forever Minutes to real payments
- Allow only the people involved in an order to join its live-tracking room
- Move the queue back to Redis so the backend can run on more than one server
- Add Razorpay

## Credits

The fashion store started from [Imtiaz4530](https://github.com/Imtiaz4530)'s MERN e-commerce project, which is the first three commits here. Forever Minutes, the store and rider apps and the admin additions were built on top of it by [Anup Tiwari](https://github.com/anuptiwari7033).
