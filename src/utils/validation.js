import validator from "validator";

import { ALLOWED_UPDATES } from "../constant.js";

export const validateSignUpData = (req) => {
  const { display_name, email, password } = req.body;

  if (!display_name) {
    throw new Error("Name is not Valid !");
  } else if (display_name.length < 4 || display_name.length > 50) {
    throw new Error("First Name should be 4 to 50 Characters");
  } else if (!validator.isEmail(email)) {
    throw new Error("Email is Not Valid !");
  } else if (!validator.isStrongPassword(password)) {
    throw new Error("Please Enter Strong Password...");
  }
};

export const validateSignInData = (req) => {
  const { email, password } = req.body;
  if (!validator.isEmail(email)) {
    throw new Error("Email is Not Valid !");
  } else if (!validator.isStrongPassword(password)) {
    throw new Error("Enter the Valid Password");
  }
};

export const validateEditProfileData = (req) => {
  const isEditAllowed = Object.keys(req.body).every((field) =>
    ALLOWED_UPDATES.includes(field),
  );

  return isEditAllowed;
};
