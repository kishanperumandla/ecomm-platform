import { createSlice, type PayloadAction } from "@reduxjs/toolkit";

//////////// Inisde a authSlice.ts file ////////////

export interface User {
id: number;
name: string;
}

interface AuthState {
user: User | null;
}

const initialState: AuthState = {
user: null,
};

const authSlice = createSlice({
name: "auth",
initialState,
reducers: {
setUser(state, action: PayloadAction<User>) {
state.user = action.payload;
},
clearUser(state) {
state.user = null;
},
},
});

export const { setUser, clearUser } = authSlice.actions; // to send user data or clear user in the global state, wherever from the application
export default authSlice.reducer; // for store configuration file

//////////// Inside ordersSlice.ts ////////////

export interface Order {
id: number;
name: string;
}

interface OrderState {
orders: Order[];
}

const initialState: OrderState = {
orders: [],
};

const orderSlice = createSlice({
name: "order",
initialState,
reducers: {
setOrder(state, action: PayloadAction<Order>) {
state.orders.push(action.payload);
},
clearOrder(state, action: PayloadAction<number>) {
state.orders = state.orders.filter((order) => order.id !== action.payload);
},
},
});

export const { setOrder, clearOrder } = orderSlice.actions; // to send orders data or clear orders from the global state, wherever from the application
export default orderSlice.reducer; // for store configuration file

// Inisde a store.ts file
import { configureStore } from "@reduxjs/toolkit";
import authReducer from "./authSlice";
import orderReducer from "./ordersSlice";

export const store = configureStore({
reducer: {
auth: authReducer,
order: orderReducer,
},
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;

// Inside some orders.ts file
import { store } from "./store";
import { setOrder } from "./ordersSlice";

store.dispatch(setOrder({ id: 1, name: "Mango" }));

// Inside some auth.ts file
import { store } from "./store";
import { setUser } from "./authSlice";

store.dispatch(setUser({ id: 1, name: "Ada" }));
