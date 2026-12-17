# Nile Telecom ERD (20 Tables)

```mermaid
erDiagram
  CUSTOMERS ||--o{ CUSTOMER_CONTACT_NUMBERS : has
  CUSTOMERS ||--o{ MOBILE_LINES : owns
  CUSTOMERS ||--o{ TRANSACTIONS : initiates
  CUSTOMERS ||--o{ SUPPORT_TICKETS : opens
  CUSTOMERS ||--o{ TICKET_UPDATES : writes

  BRANCHES ||--o{ EMPLOYEES : employs
  BRANCHES ||--o{ MOBILE_LINES : activates

  EMPLOYEES ||--o{ SUPPORT_TICKETS : assigned_to
  EMPLOYEES ||--o{ TICKET_UPDATES : responds

  MOBILE_LINES ||--o{ NUMBER_ASSIGNMENTS : binds
  PHONE_NUMBERS ||--o{ NUMBER_ASSIGNMENTS : assigned_in
  MOBILE_LINES ||--o{ SIM_ASSIGNMENTS : binds
  SIM_CARDS ||--o{ SIM_ASSIGNMENTS : assigned_in

  MOBILE_LINES ||--o{ TRANSACTIONS : records
  MOBILE_LINES ||--o{ SUBSCRIPTIONS : subscribes
  MOBILE_LINES ||--o{ USAGE_RECORDS : consumes
  MOBILE_LINES ||--o{ USAGE_CHARGES : charged_for
  MOBILE_LINES ||--o{ SUPPORT_TICKETS : concerns

  PLANS ||--o{ PLAN_ALLOWANCES : includes
  SERVICE_TYPES ||--o{ PLAN_ALLOWANCES : defines
  PLANS ||--o{ SUBSCRIPTIONS : instantiated_as

  TRANSACTIONS ||--o| TRANSACTIONS : related_to
  TRANSACTIONS ||--o| SUBSCRIPTIONS : pays_for
  TRANSACTIONS ||--o| USAGE_CHARGES : settles

  SERVICE_TYPES ||--o{ USAGE_RECORDS : classifies
  SUBSCRIPTIONS ||--o{ USAGE_RECORDS : covers
  USAGE_RECORDS ||--o| USAGE_CHARGES : bills_overflow

  SUPPORT_TICKETS ||--o{ TICKET_UPDATES : contains

  CUSTOMERS {
    int Customer_ID PK
    string Full_Name
    string National_ID UK
    string Email UK
    string Password_Hash
    string Governorate
    string City
    string Address
    enum Status
    int Failed_Login_Attempts
    datetime Locked_Until
    string Sessions_Json
    datetime Created_At
  }

  CUSTOMER_CONTACT_NUMBERS {
    int Contact_ID PK
    int Customer_ID FK
    string Contact_Number
    boolean Is_Primary
    datetime Created_At
  }

  BRANCHES {
    int Branch_ID PK
    string Branch_Name
    string Governorate
    string City
    string Address
    string Phone
    datetime Created_At
  }

  EMPLOYEES {
    int Employee_ID PK
    int Branch_ID FK
    string Full_Name
    string Email UK
    string Password_Hash
    enum Role
    enum Status
    int Failed_Login_Attempts
    datetime Locked_Until
    string Sessions_Json
    datetime Created_At
  }

  MOBILE_LINES {
    int Line_ID PK
    int Customer_ID FK
    int Branch_ID FK
    enum Line_Type
    enum Status
    datetime Activated_At
    datetime Created_At
  }

  PHONE_NUMBERS {
    int Phone_Number_ID PK
    string MSISDN UK
    enum Status
    datetime Created_At
  }

  SIM_CARDS {
    int SIM_ID PK
    string ICCID UK
    string IMSI UK
    enum SIM_Type
    enum Status
    datetime Created_At
  }

  NUMBER_ASSIGNMENTS {
    int Assignment_ID PK
    int Line_ID FK
    int Phone_Number_ID FK
    datetime Start_Date
    datetime End_Date
  }

  SIM_ASSIGNMENTS {
    int Assignment_ID PK
    int Line_ID FK
    int SIM_ID FK
    datetime Start_Date
    datetime End_Date
  }

  SERVICE_TYPES {
    int Service_Type_ID PK
    string Code UK
    string Name_Ar
    string Name_En
    string Unit
    int Default_Unit_Price
  }

  PLANS {
    int Plan_ID PK
    string Plan_Code
    int Version
    string Name_Ar
    string Name_En
    string Description_Ar
    string Description_En
    int Price
    int Validity_Days
    boolean Is_Active
    datetime Created_At
  }

  PLAN_ALLOWANCES {
    int Allowance_ID PK
    int Plan_ID FK
    int Service_Type_ID FK
    int Included_Units
    int Extra_Unit_Price
  }

  TRANSACTIONS {
    int Transaction_ID PK
    string Reference_Code UK
    int Customer_ID FK
    int Line_ID FK
    enum Transaction_Type
    enum Payment_Method
    int Amount
    enum Status
    string Failure_Reason
    string Provider_Ref
    datetime Expires_At
    int Related_Transaction_ID FK
    string Description
    datetime Created_At
  }

  SUBSCRIPTIONS {
    int Subscription_ID PK
    int Line_ID FK
    int Plan_ID FK
    int Transaction_ID FK
    datetime Start_Date
    datetime End_Date
    enum Status
    datetime Created_At
  }

  USAGE_RECORDS {
    int Usage_ID PK
    int Line_ID FK
    int Service_Type_ID FK
    int Subscription_ID FK
    int Units_Used
    datetime Usage_Timestamp
    datetime Created_At
  }

  USAGE_CHARGES {
    int Charge_ID PK
    int Usage_ID FK
    int Transaction_ID FK
    int Line_ID FK
    int Unit_Price_Applied
    int Total_Amount
    datetime Created_At
  }

  SUPPORT_TICKETS {
    int Ticket_ID PK
    int Customer_ID FK
    int Line_ID FK
    int Assigned_Employee_ID FK
    enum Category
    string Subject
    string Description
    enum Priority
    enum Status
    datetime Created_At
    datetime Updated_At
  }

  TICKET_UPDATES {
    int Update_ID PK
    int Ticket_ID FK
    enum Author_Type
    int Author_Customer_ID FK
    int Author_Employee_ID FK
    string Message
    enum New_Status
    datetime Created_At
  }

  Audit_Logs {
    int Audit_ID PK
    enum Actor_Type
    int Actor_ID
    string Action
    string Entity_Type
    string Entity_ID
    string Before_Summary
    string After_Summary
    string Ip_Address
    datetime Created_At
  }

  Idempotency_Keys {
    int ID PK
    string Idempotency_Key
    string User_Scope
    string Endpoint
    string Request_Hash
    enum Status
    int Response_Code
    string Response_Body
    datetime Created_At
    datetime Expires_At
  }
```
