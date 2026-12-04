## 1. Create Project folders structure

---

## 2. create .env

- Define Environement.
  - Development, QA, etc
- Define Server details.
  - Port, cross origin url, etc
- Define DB details,
  - Host, Port, database name, username, password, ..etc
- Screts like, Jwt token, expirey time, ..etc

---

## 3. Create seperate file for env schema like envSchema.ts.

- get env variables into this file thorugh import "dotenv/config".
- use zod, and define scehma rules.
- validate like, const parsed = envSchema.safeParse(), if it returns false for parsed.success then log the error and print in console. and exit process. now export const env = parsed.data.

---

## 4. Create the epxress app.

- first create app. const app = express()
- add pinoHttp middleware
- add helmet middleware
- add cors middleware
- add http request object conversion app.use(express.json())
- add cookieparser middleware
- add health check endpoint
- add rate limiter
- add routes
- start the server

---

## 5. Create error managemnt

- Decide how many error tyes exisst in the overall app
  - **Rate limit Errors**
    (if any of windowMs, limit, falils then throw error in its own handlers from its options with a message)
  - **body parser Erros**
    (Detect by if err has various err.type methods, based on that trwo into different error status bracket)
  - **Zod Errros**
    (Detect by if err object is instance of ZodError)
  - **App Errors**
    (Detect if err is instance of AppError )
  - **Trasport Errors (Network Erros)**
    (Detect if the error has an array of known error code like "ECONNREFUSED, ETIMEOUT, ..etc")
  - **DB erros (Database like Postgress erros)**
    (Check if the err object is an ERRROR object, and has the code? etc, and is the error code matching standard DB error codes like 532505, 532503..etc)

---

## 6. Create errors.ts file and create a "AppError" calss with all the below types of error factory mentods.

The AppError must accept the below paramenter:

- **status:** (any status code),
  - Note: lets use status codes as string values (BAD_REQUEST, UNAUTHORISED, ..etc) instead passing actual code number while defining these error methods. these status string must be mapped to respective status numbers from a statuses array.
- **code:**
  (any consistent codes, like INAVLI_REQUEST or CONSTRAINT_ERRROR or so the FE will use these for displaying different erros),
- **message:** "Any meanign full custome message relevent to the erros",
- **details:** (it is optional, but pass any info like fileds:[] in whihc the errror happened),
- **cause** (it is optional, but usually pass the original err as it is so that the global error handler can use it for later to log in pino logger),
- **logContenxt:** (it is useful when any unknow error occures to tell in whihc context or area, ex: {logContext: { dependency: "postgres" }, cause: err }.

### Status codes

The below are all the status codes for whihc each of them should be having a static factory method inside AppError calss. so that the user can use them directly when they throw an error. ex: writ eliek this
static badRequest(code, message, opt={}){
return new AppError.bardRequest("BAD_REQUEST", code, message, opt.details, opt.casue, opt.logContext);
}

- **400 (BAD_REQUEST)**
  For all the wrong input detials from the client
- **401 (UNAUTHORISED)**
  like password not match or or cookie or JWT expire
- **402 (FORBIDDEN)**
  like "role" eligibility
- **409 (CONFLICT)**
  Like already existing, duplicate contacts, etc
- **422 (UNPROCESSABLE_ENTITY)**
  like
- **429 (TOOMANY_REQUESTS)**
  Like in rate Limitter
- **500 (INTERNAL_SERVER_ERROR)**
  Anything uknows erros apart from network, DB erros, etc)
- **502 (BAD_GATEWAY)**
  If an external service gives an error or response we cannot use, used by adapters or integrations)
- **503 (SERVICE_NOT_AVAILABLE)**
  For all types of external service connection erros like Network erros, ex: node port connection erros or DB internal network related errros
- **504 (GATEWAY_TIMEOUT)**
  If any external or remote service do not answer in time

---

## 7. Implement the global error handler

- As it recieves errors mainly from different kinds, like either they are:
- **App Erros:**
  (whihc are basically converted into AppError error like strucutre/instance, for example, DB(Postgress) erros OR Network erros OR any application level(Business Logic, ..etc) errors OR Rate limitter erros etc) .
- **Network Errors:**
  (Even these errors are alos handled in the db root level asignst known network erro codes, and tranlated into AppError like error, there could be some unknown network errors would still come into global erro handler, so this check needs to be still importennt ).
- **Anyother Erros:**
  These are any other non handled errors (For exmple: body parser errors, zod erros, some any kind of other random erros ).
  _Note: example code for seperating errors: const known = err instanceof AppError ? err : (mapTransportError(err) ?? err);_

---

## 8. Now convert the above errors into a standard response object to send to the FE(front end).

- First lets Convert the unhandled errors(in another terms, they are directly thrown whihc are not manually thrown).
- like bodyparser, zod.
  - **Body Parser:**
    (check if the err has "type" property and check if it has any of values like "entity.parse.failed" OR "entity.too.large", then tranlate them into general Error object (not AppError) with 400(INVALID_JSON) or 413(PAYLOAD_TOO_LARGE) respectively. If not matched with any of those values, then return the error as standard same Error object with err.status and BAD_REQUEST code , and message: "Invalid Request")
  - **Zod parser:**
    (Chek if the erro is zod erro by checking the err instance, and return the error object with status(400), code:"BAD REQUEST", Message:"Invalid Request", details: err.issues.map(issue=> ({ field: issue.path.join("."), message: issue.message })) )
    _Remeber: lets not convert the erros into AppError in the global error handler, that cna be done before reaching tot he global error handler_
  - **AppErrors:**
    (check if the err is instance of AppError and then construct the standard response object like state, code, message, details, cause, logContext) and then return it.
  - If not matches any of the above then return it as a standard Internal server error , i.e, return { status: 500, code: "INTERNAL_SERVER_ERROR", message: "Something went wrong" };

---

## 9.Now after receiving the normalized errors from above convertions into general erros structure, use it to send in the response.

- Do not send the cause or logContext in the FE response. exposing them will cause a security threat.
- onlyr the bleow are allowed
- status, code, message, details and requestId (this is attached to req using pino).

---

## 10. Now logg all the errors in pino logger as below.

- Detect if the erross if they belogns to server erros or general info errors or warning as below.
  - error.status >= 500 conside all of them as pino log level as "error".
  - error.status === "401" consider it as level "warning" as it is only relate to unauthorised.
  - All other status can be consdered as level "info".

---

## 11. Create the database connector in a db.ts file

- Use create a pool using host, port, username, password and database name, idleTimeoutMillis,... etc.
- Create db query adapter.
  - Check and Map the erros if they are Trasnport Errors (Network) OR Postgres (DB) Erros, if none of these errors then Throw a AppError.internal with Internal Server error and "Something went wrong message".
- if the transport errors are not expected ones then throw them as SERVICE NOT AVAILABLE error with as Pls try again later message.

## 12. Now create the pino http configurations and Pino logger

- first create pino logger
- Then include the logger in the httpPinelogger
- Here the requestId will eb generated in httpPino laggoer and attached to each of the request.

## 13. API folder structure.

implement ll services/Ais, as module specific architecure
each Service must have a module folder and it must contain seperate layers to process the requests from recievng to send back to FE.

1. serviceName.schema.ts
2. serviceName.routes.ts
3. serviceName.controllers.ts
4. serviceName.service.ts
5. serviceName.repository.ts

## 13. now implement the actual services for most common and importnet routes

- **Register API/service:**

1. Schema:


    - Define the schema of a the incoming Register data using zod and generate required types out of it ot be used lated in the project.

2. Routes:


    - authLimitter: this is much needed to put a rat elimitter whihc must work a different from general auth limitter
    - Validate Request:  the request has to pass through zod schema "validate" middle ware
      1. "validate" is a zod validator utiity function whihc would accepts all types of incoming zod schema as parameter and then compare the req.body OR req.params OR req.query object with the  zod schema paramater. THis mplementation must leverage JS closuere approach.
      2. Once the appropritate object is captured in a local "validated" body then pass it to the res.locals.validate = validate.
      3. lets not use "safeParse" menthod to validate hte schema here, instead use the "parse", so that it will directly throws the erors into the global error handler.

3. Controllers:


    - Get the data from previous validated schema through "res.locals.validate"
    - Send it though the register service .
    - controller must be only reposibele for receiving validated request data from FE. It should not validte or do any business operations or any database iperations.
    - controller recives the data from the service asynchronoulsy or synchronously and immediately send as a response to the FE.
    - if any potenstial application error expected here, through it using "AppError" with availbale factory menthods or custome inputs into the same "AppError".

4. Service:


    - service recives the data from cotroller and it must be contain only the business logic operations or ay data transaformation.
    For example:
      1. hashing password(bcrypt), or removing or adding any fileds.
      2. transforming any other fileds over the data like mathemetical operations like addting, division or any rpice conversion...etc.
      3. then the final data need to be sent to the repository.
      4. service recives the data from the repository asynchronoulsy once the db operation si done and it immediately return back to controller
      5. if any potenstial application error expected here, through it using "AppError" with availbale factory menthods or custome inputs into the same "AppError".

5. Repository


    - Repository recieves the data from the service and does all the data base operations like, insert, get, update , delete etc operations and returns the data back to service.
    - if any potenstial DB or Nttwork error or any uknown error expected here, map them as per each error and through the using "AppError" with availbale factory menthods or custome inputs into the same "AppError".

- **User by Email API/service:**
  1. Schema:  
     Defien zod schema
  2. Routes:
  - No specific Limitter is required for this kind of public endpiint, the general limitter at global level is enoguh.
  - validate the incoming emial Request Data using zod Schema
  3. Controller
  - Controller should be reciveing the validated zod data from res.locals.validate.
  - then pass the data to service
  - once service hads the user data to controller, it should besending as response to the same end point.
  4. Service
  - service will passes the data to repository
  - once after receving the user from repository, returns it back to the coontroller
  5. Repository
  - Repository will do a DB SELCT query using the email value and fetches a user record
  - if now user is found thro a AppError with NotFound staus.
  - the user will be passed back to the service

  - **Login API/service:**
  1. Schema:  
     Defien zod schema
  2. Routes:
  - loginLimitter: this is much needed to put a rat elimitter whihc must work a different from general auth limitter
  - validate the incoming Login Request Data using zod Schema
  3. Controller
  - Controller should be reciveing the validated zod data from res.locals.validate.
  - send to the data to login service
  - the service sends the existing user once after the fetching from DB and comparing a the password successfully.
  - then use the use details to createa jwt token.
  - now create seperate file in current auth module folder and create signJwt function, and pass the user's details to such fucntion and and create the jwt using the user's role and id.
  - get the the successfylly created jwt into this controller.
  - now create a custome setAuthCookie function and pass the response "res" amd "token" to it,
  - then isde that function attacha the cookie to the "res" by inserting the token.
  - thne in the cortroller , send the response with a message and user , like { message: "logged in successfully", user }.
  4. Service
  - get the user's password from the data base using the above Get User by Email service. (Directly use the get the user by emails service)
  - once the user is fetched it should take the password and compare using bcrypt.
  - if the cpare password is success then send the use details back to controller by excluding the password.
  - if not success throw AppError , unauthorised error.

---

# Additional steps (missing from the process above)

## 14. Project setup and tooling (goes with step 1)

- Set up TypeScript (tsconfig.json) with strict mode on.
- Set up ESLint and Prettier for consistent code style.
- Add package.json scripts: dev, build, start, lint, test.
- Add a .gitignore (node_modules, dist, .env).

## 15. Environment example file (goes with step 2)

- Commit a .env.example file that lists every variable name from .env with placeholder values, so a new developer knows what to set.
- Never commit the real .env file.

## 16. Express app hardening (goes with step 4)

- Set "trust proxy" when the app runs behind a load balancer or reverse proxy, so the rate limiter sees the real client IP.
- Set a body size limit: app.use(express.json({ limit: "..." })).
- Restrict CORS to the configured origin and enable credentials, because auth uses cookies.
- Add a "route not found" (404) handler after all routes.
- Register the global error handler last, after the 404 handler.
- Handle graceful shutdown in index.ts (SIGTERM / SIGINT): stop accepting new requests, close the DB pool, then exit.

## 17. Correct standard values (goes with steps 5, 6 and 10)

- 403 is FORBIDDEN (402 is "Payment Required").
- Standard names: SERVICE_UNAVAILABLE and TOO_MANY_REQUESTS.
- Add 404 (NOT_FOUND), it is already used by the Get User by Email repository.
- Known network error codes: ECONNREFUSED, ETIMEDOUT, ECONNRESET, ENOTFOUND, EAI_AGAIN.
- Known Postgres (SQLSTATE) codes: 23505 (unique violation), 23503 (foreign key violation), 23502 (not-null violation), 22P02 (invalid input syntax), 40001 (serialization failure), 40P01 (deadlock), 57P01 (admin shutdown), 53300 (too many connections), and the 08xxx family (connection errors).
- Compare the status as a number (error.status === 401), and use the Pino level name "warn".

## 18. Database safety and migrations (goes with step 11)

- Use parameterised queries only ($1, $2, ...), never string concatenation, to prevent SQL injection.
- Listen to the pool "error" event so an idle client error does not crash the process.
- Set connectionTimeoutMillis and max on the pool.
- Add database migrations (for example node-pg-migrate) so the schema is versioned and repeatable.

## 19. Logging safety (goes with steps 10 and 12)

- Configure Pino "redact" for sensitive fields such as req.headers.authorization and req.headers.cookie.
- Never log passwords or tokens.
- Always include the requestId in error logs, so a log line can be matched with the error the user saw.

## 20. Authentication middleware, current user and logout

- verifyJwt helper (in the auth module, next to signJwt): verifies the token signature and expiry and returns the payload.
- Auth middleware:
  - read the token from the cookie
  - if it is missing, invalid or expired, throw AppError unauthorised
  - otherwise attach the user to res.locals.user
  - provide a typed helper to read the user back from res.locals
- Role-based authorisation: a requireRole("admin") style middleware that throws AppError forbidden when the user's role is not allowed.
- GET /me: protected by the auth middleware, returns the logged-in user.
- POST /logout: clears the auth cookie using the same options that were used to set it.
- Cookie options for setAuthCookie: httpOnly, secure (in production), sameSite, maxAge.

## 21. Security notes on the existing services

- Register: map a duplicate email (Postgres 23505) to AppError conflict, and never return the password hash.
- Login: use one generic message (for example "Invalid email or password") for both an unknown email and a wrong password, so attackers cannot find which emails exist. Convert the NOT_FOUND from the repository into this 401.
- User by Email: if exposed publicly, it lets anyone check which emails are registered. Prefer using it only internally (from the login service) or protect it with authentication.
- For 500-level errors, always send a generic message to the FE.

## 22. Testing

- Unit tests for services (business logic).
- Integration tests for routes (for example Vitest or Jest with Supertest).
- Use a separate test database and a test environment (NODE_ENV=test).

## 23. API documentation

- Add an OpenAPI/Swagger spec, ideally generated from the zod schemas.

## 24. Docker

- Add a Dockerfile for the API.
- Add a docker-compose.yml that runs the API and Postgres together for local development.

## 25. CI

- Add a pipeline that runs lint, type-check and tests on every pull request.

## 26. Further features and modules

- Password reset and email verification flows.
- Pagination, filtering and sorting conventions for list endpoints.
- Remaining modules: products, orders (use database transactions when creating an order), payments.
